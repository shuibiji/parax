/**
 * @fileoverview 验证全局配置的多进程写入、锁竞争和失效锁恢复
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const SOURCE = join(ROOT, "bin", "parax-config.ts");
const SLUG_SOURCE = join(ROOT, "bin", "parax-slug.ts");
const UI_LOCALE_SOURCE = join(ROOT, "lib", "ui-locale.ts");
const PROJECT_SETTINGS_SOURCE = join(ROOT, "lib", "project-settings.ts");
const BRANCH_POLICY_SOURCE = join(ROOT, "lib", "branch-policy.ts");
const FILE_TRANSACTION_SOURCE = join(ROOT, "lib", "file-transaction.ts");
const LOCK_TIMEOUT_MS = 5_000;

let sandbox = UNINITIALIZED_DIR;
let home = "";
let stateRoot = "";
let configFile = "";
let lockDir = "";

interface RunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/**
 * 生成隔离环境变量
 * @param overrides 覆盖项
 * @returns 子进程环境变量
 */
function env(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    ...process.env,
    HOME: home,
    PARAX_STATE_ROOT: stateRoot,
    ...overrides,
  } as Record<string, string>;
}

/**
 * 同步执行配置 CLI
 * @param args CLI 参数
 * @param overrides 环境变量覆盖项
 * @param source CLI 源文件
 * @returns 命令结果
 */
function run(
  args: readonly string[],
  overrides: Record<string, string> = {},
  source = SOURCE,
): RunResult {
  const p = Bun.spawnSync([process.execPath, source, ...args], {
    cwd: sandbox,
    env: env(overrides),
    stdout: "pipe",
    stderr: "pipe",
    timeout: LOCK_TIMEOUT_MS + 3_000,
  });
  return {
    exitCode: p.exitCode,
    stdout: p.stdout.toString(),
    stderr: p.stderr.toString(),
  };
}

/**
 * 通过生产批量接口应用配置变更
 * @param changes 配置变更
 * @returns 命令结果
 */
function runBatch(changes: readonly Record<string, unknown>[]): RunResult {
  const code = [
    `import {applyConfigChanges} from ${JSON.stringify(pathToFileURL(SOURCE).href)};`,
    `applyConfigChanges(${JSON.stringify(changes)});`,
  ].join("\n");
  const result = Bun.spawnSync([process.execPath, "-e", code], {
    cwd: sandbox,
    env: env(),
    stdout: "pipe",
    stderr: "pipe",
    timeout: LOCK_TIMEOUT_MS + 3_000,
  });
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

/**
 * 异步启动单项配置写入
 * @param key 配置键
 * @param value 配置值
 * @param overrides 环境变量覆盖项
 * @param source CLI 源文件
 * @returns 子进程
 */
function spawnSet(
  key: string,
  value: string,
  overrides: Record<string, string> = {},
  source = SOURCE,
): ReturnType<typeof Bun.spawn> {
  return Bun.spawn([process.execPath, source, "set", key, value], {
    cwd: sandbox,
    env: env(overrides),
    stdout: "pipe",
    stderr: "pipe",
  });
}

/**
 * 收集异步子进程结果
 * @param child 子进程
 * @returns 命令结果
 */
async function finish(child: ReturnType<typeof Bun.spawn>): Promise<RunResult> {
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout as ReadableStream<Uint8Array>).text(),
    new Response(child.stderr as ReadableStream<Uint8Array>).text(),
  ]);
  return {exitCode, stdout, stderr};
}

/**
 * 等待条件成立
 * @param predicate 完成条件
 * @param timeoutMs 超时时间
 */
async function waitFor(predicate: () => boolean, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) {
      throw new Error(`condition not met within ${timeoutMs}ms`);
    }
    await Bun.sleep(10);
  }
}

/**
 * 读取已存配置
 * @returns 配置键值
 */
function stored(): Record<string, string> {
  return JSON.parse(readFileSync(configFile, "utf8")) as Record<string, string>;
}

/**
 * 写入锁拥有者元数据
 * @param pid 进程编号
 * @param token 拥有者令牌
 */
function writeOwner(pid: number, token: string): void {
  mkdirSync(lockDir, {recursive: true});
  writeFileSync(
    join(lockDir, "owner.json"),
    `${JSON.stringify({pid, token, createdAt: Date.now()})}\n`,
  );
}

/**
 * 启动持有配置锁的辅助进程
 * @returns 持锁进程和同步路径
 */
function startLiveHolder(): {
  process: ReturnType<typeof Bun.spawn>;
  ready: string;
  release: string;
} {
  const holderSource = join(sandbox, "hold-config-lock.ts");
  const ready = join(sandbox, "holder-ready");
  const release = join(sandbox, "holder-release");
  writeFileSync(holderSource, `
import {existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {join} from "node:path";
const [lockDir, ready, release] = process.argv.slice(2);
const token = \`holder-\${process.pid}-\${Date.now()}\`;
mkdirSync(lockDir!);
writeFileSync(join(lockDir!, "owner.json"), JSON.stringify({pid: process.pid, token, createdAt: Date.now()}) + "\\n");
writeFileSync(ready!, "ready\\n");
try {
  while (!existsSync(release!)) {
    Bun.sleepSync(10);
  }
} finally {
  try {
    const owner = JSON.parse(readFileSync(join(lockDir!, "owner.json"), "utf8"));
    if (owner.token === token) {
      rmSync(lockDir!, {recursive: true, force: true});
    }
  } catch {
  }
}
`);
  const child = Bun.spawn([process.execPath, holderSource, lockDir, ready, release], {
    cwd: sandbox,
    env: env(),
    stdout: "pipe",
    stderr: "pipe",
  });
  return {process: child, ready, release};
}

beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "parax-config-concurrency-"));
  home = join(sandbox, "home");
  stateRoot = join(sandbox, "state-root");
  configFile = join(stateRoot, "config.json");
  lockDir = `${configFile}.lock`;
  mkdirSync(home, {recursive: true});
  mkdirSync(stateRoot, {recursive: true});
});

afterEach(() => {
  rmSync(sandbox, {recursive: true, force: true});
});

describe("parax-config real CLI persistence", () => {
  test("set persists; get, list, and is-set read the same file", () => {
    expect(run(["is-set", "explain_level"])).toEqual({
      exitCode: 0,
      stdout: "false",
      stderr: "",
    });

    expect(run(["set", "explain_level", "terse"]).exitCode).toBe(0);
    expect(run(["get", "explain_level"]).stdout).toBe("terse");
    expect(run(["is-set", "explain_level"]).stdout).toBe("true");
    const list = JSON.parse(run(["list"]).stdout) as Array<Record<string, string>>;
    expect(list).toContainEqual({key: "explain_level", value: "terse", source: "set"});
    expect(existsSync(join(home, ".parax", "config.json"))).toBe(false);
  });

  test("a second setting preserves the first; invalid input changes nothing", () => {
    expect(run(["set", "explain_level", "terse"]).exitCode).toBe(0);
    expect(run(["set", "update_check", "false"]).exitCode).toBe(0);
    expect(stored()).toMatchObject({explain_level: "terse", update_check: "false"});

    const before = readFileSync(configFile, "utf8");
    const invalid = run(["set", "update_check", "not-a-boolean"]);
    expect(invalid.exitCode).toBe(1);
    expect(readFileSync(configFile, "utf8")).toBe(before);
  });
  test("applies selected set and reset actions in one locked write", () => {
    expect(run(["set", "explain_level", "terse"]).exitCode).toBe(0);
    expect(run(["set", "update_check", "false"]).exitCode).toBe(0);

    const result = runBatch([
      {key: "auto_upgrade", label: "Automatic upgrades", action: "set", value: "true", previous: "false"},
      {key: "update_check", label: "Update checks", action: "reset", previous: "false"},
      {key: "tui_language", label: "Interface language", action: "set", value: "zh-CN", previous: "auto"},
    ]);
    expect(result.exitCode, result.stderr).toBe(0);
    expect(stored()).toEqual({
      explain_level: "terse",
      auto_upgrade: "true",
      tui_language: "zh-CN",
    });
    expect(existsSync(lockDir)).toBe(false);
  });

  test("rejects an invalid batch before changing any stored value", () => {
    expect(run(["set", "explain_level", "terse"]).exitCode).toBe(0);
    const before = readFileSync(configFile, "utf8");
    const result = runBatch([
      {key: "auto_upgrade", label: "Automatic upgrades", action: "set", value: "true", previous: "false"},
      {key: "unknown", label: "Unknown", action: "reset", previous: "false"},
    ]);
    expect(result.exitCode).not.toBe(0);
    expect(readFileSync(configFile, "utf8")).toBe(before);
  });
});

describe("parax-config real lock contention", () => {
  test("a live owner makes the real writer wait, then the writer succeeds", async () => {
    expect(run(["set", "explain_level", "terse"]).exitCode).toBe(0);
    const before = readFileSync(configFile, "utf8");
    const holder = startLiveHolder();
    let writer: ReturnType<typeof Bun.spawn> | null = null;
    try {
      await waitFor(() => existsSync(holder.ready));
      writer = spawnSet("update_check", "false");
      let finished = false;
      void writer.exited.then(() => {
        finished = true;
      });
      await Bun.sleep(200);
      expect(finished, "writer finished while another live process held the lock").toBe(false);
      expect(readFileSync(configFile, "utf8"), "waiting writer changed config early").toBe(before);

      writeFileSync(holder.release, "release\n");
      expect((await finish(writer)).exitCode).toBe(0);
      expect(stored()).toMatchObject({explain_level: "terse", update_check: "false"});
      await holder.process.exited;
      expect(existsSync(lockDir)).toBe(false);
    } finally {
      writeFileSync(holder.release, "release\n");
      holder.process.kill();
      if (writer) {
        writer.kill();
      }
      await Promise.allSettled([holder.process.exited, writer?.exited]);
    }
  });

  test("nine real writers preserve all nine independent settings", async () => {
    const settings = [
      ["explain_level", "terse"],
      ["tui_language", "en"],
      ["routing_declined", "true"],
      ["update_check", "false"],
      ["auto_upgrade", "true"],
      ["codex_reviews", "disabled"],
      ["question_tuning", "true"],
      ["cross_project_learnings", "true"],
      ["workspace_root", "/tmp/parax-workspaces"],
    ] as const;
    const results = await Promise.all(settings.map(([key, value]) => finish(spawnSet(key, value))));
    expect(results.map((r) => r.exitCode)).toEqual(settings.map(() => 0));
    expect(stored()).toEqual(Object.fromEntries(settings));
    expect(existsSync(lockDir)).toBe(false);
  });

  test("a dead owner's lock is reclaimed", async () => {
    const dead = Bun.spawn([process.execPath, "-e", ""], {stdout: "ignore", stderr: "ignore"});
    const deadPid = dead.pid;
    await dead.exited;
    writeOwner(deadPid, "dead-owner");

    const result = run(["set", "update_check", "false"]);
    expect(result.exitCode, result.stderr).toBe(0);
    expect(stored()).toMatchObject({update_check: "false"});
    expect(existsSync(lockDir)).toBe(false);
  });

  test.each([
    ["missing owner metadata", null],
    ["corrupt owner metadata", "{not-json\n"],
  ])("an old lock with %s is reclaimed", (_name, ownerText) => {
    mkdirSync(lockDir, {recursive: true});
    if (ownerText !== null) {
      writeFileSync(join(lockDir, "owner.json"), ownerText);
    }
    const old = new Date(Date.now() - 2_000);
    utimesSync(lockDir, old, old);

    const result = run(["set", "update_check", "false"]);
    expect(result.exitCode, result.stderr).toBe(0);
    expect(stored()).toMatchObject({update_check: "false"});
    expect(existsSync(lockDir)).toBe(false);
  });

  test("a live owner held past the timeout fails clearly without changing config", async () => {
    expect(run(["set", "explain_level", "terse"]).exitCode).toBe(0);
    const before = readFileSync(configFile, "utf8");
    const holder = startLiveHolder();
    try {
      await waitFor(() => existsSync(holder.ready));
      const result = run(["set", "update_check", "false"]);
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain("timed out waiting for config lock");
      expect(readFileSync(configFile, "utf8")).toBe(before);
      expect(existsSync(lockDir)).toBe(true);
    } finally {
      writeFileSync(holder.release, "release\n");
      await holder.process.exited;
    }
  }, LOCK_TIMEOUT_MS + 5_000);
});

describe("the contention guard bites when locking is removed", () => {
  test("a no-lock copy with a post-read barrier deterministically loses one update", async () => {
    const fixtureRoot = join(sandbox, "mutant-runtime");
    const fixtureBin = join(fixtureRoot, "bin");
    const fixtureLib = join(fixtureRoot, "lib");
    mkdirSync(fixtureBin, {recursive: true});
    mkdirSync(fixtureLib, {recursive: true});
    copyFileSync(SOURCE, join(fixtureBin, "parax-config.ts"));
    copyFileSync(SLUG_SOURCE, join(fixtureBin, "parax-slug.ts"));
    copyFileSync(UI_LOCALE_SOURCE, join(fixtureLib, "ui-locale.ts"));
    copyFileSync(PROJECT_SETTINGS_SOURCE, join(fixtureLib, "project-settings.ts"));
    copyFileSync(BRANCH_POLICY_SOURCE, join(fixtureLib, "branch-policy.ts"));
    copyFileSync(FILE_TRANSACTION_SOURCE, join(fixtureLib, "file-transaction.ts"));

    const fixtureSource = join(fixtureBin, "parax-config.ts");
    const original = readFileSync(fixtureSource, "utf8");
    const openAnchor = "        case \"set\": {\n            withConfigLock(() => {\n                const stored = loadStored();";
    const closeAnchor = "                saveStored(stored);\n            });\n            return 0;\n        }\n        case \"reset\": {";
    expect(original.split(openAnchor).length - 1, "lock mutation anchor is not unique").toBe(1);
    expect(original.split(closeAnchor).length - 1, "lock closing anchor is not unique").toBe(1);

    const barrier = `        case "set": {\n            (() => {\n                const stored = loadStored();\n                const ready = process.env.PARAX_TEST_READY!;\n                const peerReady = process.env.PARAX_TEST_PEER_READY!;\n                writeFileSync(ready, "ready\\n");\n                while (!existsSync(peerReady)) Bun.sleepSync(5);`;
    const mutated = original
      .replace(openAnchor, barrier)
      .replace(
        closeAnchor,
        "                saveStored(stored);\n            })();\n            return 0;\n        }\n        case \"reset\": {",
      );
    writeFileSync(fixtureSource, mutated);
    const onDisk = readFileSync(fixtureSource, "utf8");
    expect(onDisk).toContain("PARAX_TEST_PEER_READY");
    expect(onDisk).not.toContain(openAnchor);

    const readyA = join(sandbox, "mutant-a-ready");
    const readyB = join(sandbox, "mutant-b-ready");
    const a = spawnSet("update_check", "false", {
      PARAX_TEST_READY: readyA,
      PARAX_TEST_PEER_READY: readyB,
    }, fixtureSource);
    const b = spawnSet("auto_upgrade", "true", {
      PARAX_TEST_READY: readyB,
      PARAX_TEST_PEER_READY: readyA,
    }, fixtureSource);
    const results = await Promise.all([finish(a), finish(b)]);
    expect(
      results.map((result) => result.exitCode),
      results.map((result) => result.stderr).join("\n"),
    ).toEqual([0, 0]);
    const final = stored();
    const survived = ["update_check", "auto_upgrade"].filter((key) => key in final);
    expect(survived, `no-lock mutant unexpectedly preserved both: ${JSON.stringify(final)}`).toHaveLength(1);
  });
});
