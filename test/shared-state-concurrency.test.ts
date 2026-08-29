/**
 * @fileoverview 验证共享状态的多进程写入按目标文件串行化
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {withFileLock, writeFileAtomic} from "../lib/file-transaction.ts";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const PREFERENCE_SOURCE = join(ROOT, "bin", "parax-question-preference.ts");
const QUESTION_LOG_SOURCE = join(ROOT, "bin", "parax-question-log.ts");
const SLUG_SOURCE = join(ROOT, "bin", "parax-slug.ts");
const SETUP_SOURCE = join(ROOT, "setup.ts");
const UNINSTALL_SOURCE = join(ROOT, "bin", "parax-uninstall.ts");

let sandbox = UNINITIALIZED_DIR;
let home = "";
let stateRoot = "";
let configDir = "";
let slug = "";

interface RunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/**
 * 构造子进程隔离环境
 * @returns 环境变量
 */
function childEnv(): Record<string, string> {
  return {
    ...process.env,
    HOME: home,
    PARAX_STATE_ROOT: stateRoot,
    CLAUDE_CONFIG_DIR: configDir,
  } as Record<string, string>;
}

/**
 * 启动测试 CLI
 * @param source CLI 源文件
 * @param args 命令参数
 * @returns 子进程
 */
function spawnCli(source: string, args: readonly string[]): ReturnType<typeof Bun.spawn> {
  return Bun.spawn([process.execPath, source, ...args], {
    cwd: sandbox,
    env: childEnv(),
    stdout: "pipe",
    stderr: "pipe",
  });
}

/**
 * 收集子进程结果
 * @param proc 子进程
 * @returns 命令结果
 */
async function finish(proc: ReturnType<typeof Bun.spawn>): Promise<RunResult> {
  const [exitCode, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout as ReadableStream<Uint8Array>).text(),
    new Response(proc.stderr as ReadableStream<Uint8Array>).text(),
  ]);
  return {exitCode, stdout, stderr};
}

/**
 * 创建子进程退出观察器
 * @param proc 子进程
 * @returns 退出状态读取函数
 */
function watchExit(proc: ReturnType<typeof Bun.spawn>): () => boolean {
  let finished = false;
  void proc.exited.then(() => { finished = true; });
  return () => finished;
}

/**
 * 创建并持有活动锁
 * @param target 受保护文件
 * @returns 释放锁的函数
 */
function holdLiveLock(target: string): () => void {
  const lockDir = `${target}.lock`;
  mkdirSync(lockDir, {recursive: true});
  writeFileSync(
    join(lockDir, "owner.json"),
    `${JSON.stringify({pid: process.pid, token: `test-${process.pid}`, createdAt: Date.now()})}\n`,
  );
  return () => rmSync(lockDir, {recursive: true, force: true});
}

/**
 * 定位项目状态文件
 * @param name 文件名
 * @returns 状态文件路径
 */
function projectFile(name: string): string {
  return join(stateRoot, "projects", slug, name);
}

/**
 * 等待条件成立
 * @param predicate 条件函数
 * @param timeoutMs 超时毫秒数
 */
async function waitFor(predicate: () => boolean, timeoutMs = 3_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) {
      throw new Error(`condition not met within ${timeoutMs}ms`);
    }
    await Bun.sleep(10);
  }
}

beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "parax-shared-state-concurrency-"));
  home = join(sandbox, "home");
  stateRoot = join(sandbox, "state");
  configDir = join(sandbox, "claude-config");
  mkdirSync(home, {recursive: true});
  mkdirSync(stateRoot, {recursive: true});
  mkdirSync(configDir, {recursive: true});

  const result = Bun.spawnSync([process.execPath, SLUG_SOURCE], {
    cwd: sandbox,
    env: childEnv(),
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(result.exitCode, result.stderr.toString()).toBe(0);
  slug = result.stdout.toString().trim();
});

afterEach(() => {
  rmSync(sandbox, {recursive: true, force: true});
});

describe("shared file transaction", () => {
  test("a dead owner is reclaimed and the successor removes its own lock", async () => {
    const target = join(sandbox, "dead-owner.json");
    const lockDir = `${target}.lock`;
    const dead = Bun.spawn([process.execPath, "-e", ""], {stdout: "ignore", stderr: "ignore"});
    const deadPid = dead.pid;
    await dead.exited;
    mkdirSync(lockDir);
    writeFileSync(
      join(lockDir, "owner.json"),
      `${JSON.stringify({pid: deadPid, token: "dead", createdAt: Date.now()})}\n`,
    );

    expect(withFileLock(target, "test transaction", () => "recovered")).toBe("recovered");
    expect(existsSync(lockDir)).toBe(false);
  });

  test("old corrupt owner metadata is reclaimed", () => {
    const target = join(sandbox, "corrupt-owner.json");
    const lockDir = `${target}.lock`;
    mkdirSync(lockDir);
    writeFileSync(join(lockDir, "owner.json"), "{not-json\n");
    const old = new Date(Date.now() - 2_000);
    utimesSync(lockDir, old, old);

    expect(withFileLock(target, "test transaction", () => "recovered")).toBe("recovered");
    expect(existsSync(lockDir)).toBe(false);
  });

  test("allows a same-process nested transaction to reuse the outer lock", () => {
    const target = join(sandbox, "nested-lock.json");
    const lockDir = `${target}.lock`;
    const result = withFileLock(target, "outer transaction", () => {
      expect(existsSync(lockDir)).toBe(true);
      const inner = withFileLock(target, "inner transaction", () => {
        expect(existsSync(lockDir)).toBe(true);
        return "inner";
      });
      expect(existsSync(lockDir)).toBe(true);
      return inner;
    });
    expect(result).toBe("inner");
    expect(existsSync(lockDir)).toBe(false);
  });

  test("release does not delete a lock whose owner token changed", () => {
    const target = join(sandbox, "changed-owner.json");
    const lockDir = `${target}.lock`;
    withFileLock(target, "test transaction", () => {
      writeFileSync(
        join(lockDir, "owner.json"),
        `${JSON.stringify({pid: process.pid, token: "replacement", createdAt: Date.now()})}\n`,
      );
    });
    expect(existsSync(lockDir)).toBe(true);
  });

  test("atomic replacement never consumes another writer's fixed .tmp path", () => {
    const target = join(sandbox, "atomic.json");
    const foreignTemp = `${target}.tmp`;
    writeFileSync(foreignTemp, "foreign writer\n");

    writeFileAtomic(target, "new value\n");

    expect(readFileSync(target, "utf8")).toBe("new value\n");
    expect(readFileSync(foreignTemp, "utf8")).toBe("foreign writer\n");
  });
});

describe("question preferences", () => {
  test("write replaces the preference file instead of truncating it in place", async () => {
    const file = projectFile("question-preferences.json");
    mkdirSync(join(file, ".."), {recursive: true});
    writeFileSync(file, [
      "{",
      '  "existing": "always-ask"',
      "}",
      "",
    ].join("\n"));
    const inodeBefore = statSync(file).ino;

    const result = await finish(spawnCli(PREFERENCE_SOURCE, [
      "--write",
      JSON.stringify({question_id: "new-choice", preference: "never-ask", source: "plan-tune"}),
    ]));

    expect(result.exitCode, result.stderr).toBe(0);
    expect(statSync(file).ino).not.toBe(inodeBefore);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
      existing: "always-ask",
      "new-choice": "never-ask",
    });
  });

  test("read/check/stats cannot initialize the preference file through another owner's lock", async () => {
    const file = projectFile("question-preferences.json");
    mkdirSync(join(file, ".."), {recursive: true});
    const release = holdLiveLock(file);
    const workers = [
      spawnCli(PREFERENCE_SOURCE, ["--read"]),
      spawnCli(PREFERENCE_SOURCE, ["--check", "ordinary-choice", "Choose one route"]),
      spawnCli(PREFERENCE_SOURCE, ["--stats"]),
    ];
    const done = workers.map(watchExit);
    await Bun.sleep(750);
    const finishedWhileLocked = done.map((isDone) => isDone());
    const initializedWhileLocked = existsSync(file);
    release();
    const results = await Promise.all(workers.map(finish));

    expect(finishedWhileLocked, "preference readers ignored a live owner lock").toEqual([false, false, false]);
    expect(initializedWhileLocked, "a reader initialized preferences before lock release").toBe(false);
    expect(results.map((result) => result.exitCode)).toEqual([0, 0, 0]);
    expect(results[0]?.stdout).toBe("{}\n");
    expect(results[1]?.stdout).toBe("ASK_NORMALLY\n");
    expect(results[2]?.stdout).toContain("TOTAL: 0");
    expect(existsSync(file)).toBe(false);
  });

  test("write/write/clear wait for one lock and preserve every independent update", async () => {
    const file = projectFile("question-preferences.json");
    mkdirSync(join(file, ".."), {recursive: true});
    writeFileSync(file, [
      "{",
      '  "remove-me": "always-ask"',
      "}",
      "",
    ].join("\n"));
    const release = holdLiveLock(file);

    const workers = [
      spawnCli(PREFERENCE_SOURCE, [
        "--write",
        JSON.stringify({question_id: "keep-a", preference: "always-ask", source: "plan-tune"}),
      ]),
      spawnCli(PREFERENCE_SOURCE, [
        "--write",
        JSON.stringify({question_id: "keep-b", preference: "never-ask", source: "inline-user"}),
      ]),
      spawnCli(PREFERENCE_SOURCE, ["--clear", "remove-me"]),
    ];
    const done = workers.map(watchExit);
    await Bun.sleep(750);
    const finishedWhileLocked = done.map((isDone) => isDone());
    release();
    const results = await Promise.all(workers.map(finish));

    expect(finishedWhileLocked, "preference writers ignored a live owner lock").toEqual([false, false, false]);
    expect(results.map((result) => result.exitCode)).toEqual([0, 0, 0]);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
      "keep-a": "always-ask",
      "keep-b": "never-ask",
    });
  });
});

describe("question log deduplication", () => {
  test("the duplicate check and append are one transaction", async () => {
    const file = projectFile("question-log.jsonl");
    mkdirSync(join(file, ".."), {recursive: true});
    const release = holdLiveLock(file);
    const payload = JSON.stringify({
      skill: "plan",
      question_id: "shared-choice",
      source: "agent",
      tool_use_id: "tool-use-shared",
      question_summary: "Choose one route",
      user_choice: "Route A",
    });
    const workers = [
      spawnCli(QUESTION_LOG_SOURCE, [payload]),
      spawnCli(QUESTION_LOG_SOURCE, [payload]),
    ];
    const done = workers.map(watchExit);
    await Bun.sleep(750);
    const finishedWhileLocked = done.map((isDone) => isDone());
    release();
    const results = await Promise.all(workers.map(finish));

    expect(finishedWhileLocked, "question-log writers ignored a live owner lock").toEqual([false, false]);
    expect(results.map((result) => result.exitCode)).toEqual([0, 0]);
    const records = readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({source: "agent", tool_use_id: "tool-use-shared"});
    expect(results.filter((result) => result.stdout.includes("DEDUP: skipped"))).toHaveLength(1);
  });
});

describe("Claude settings", () => {
  test("legacy Hook migration waits for the settings transaction and preserves unrelated settings", async () => {
    const settingsFile = join(configDir, "settings.json");
    const runtime = join(home, ".parax", "runtime");
    const original = {
      theme: "dark",
      hooks: {
        Stop: [{matcher: "company", hooks: [{type: "command", command: "/opt/company/stop"}]}],
        PreToolUse: [{
          matcher: "Write|Edit",
          hooks: [{
            type: "command",
            command: `"${runtime}"/hosts/claude/hooks/freeze-hook`,
          }],
        }],
      },
    };
    writeFileSync(settingsFile, `${JSON.stringify(original, null, 2)}\n`);
    const inodeBefore = statSync(settingsFile).ino;
    const foreignTemp = `${settingsFile}.tmp`;
    writeFileSync(foreignTemp, "foreign writer\n");
    const before = readFileSync(settingsFile, "utf8");
    const release = holdLiveLock(settingsFile);
    const setup = spawnCli(SETUP_SOURCE, ["--host", "claude", "--quiet"]);
    const isDone = watchExit(setup);
    const expectedSkills = readdirSync(join(ROOT, "skills"))
      .filter((name) => existsSync(join(ROOT, "skills", name, "SKILL.md"))).length;

    const pluginSkills = join(configDir, "skills", "parax", "skills");
    await waitFor(() => isDone() || (
      existsSync(pluginSkills)
      && readdirSync(pluginSkills).length === expectedSkills
    ));
    await Bun.sleep(150);
    const finishedWhileLocked = isDone();
    const changedWhileLocked = readFileSync(settingsFile, "utf8") !== before;
    release();
    const result = await finish(setup);

    expect(finishedWhileLocked, "setup ignored the live settings lock").toBe(false);
    expect(changedWhileLocked, "setup rewrote settings before lock release").toBe(false);
    expect(result.exitCode, result.stderr).toBe(0);
    expect(statSync(settingsFile).ino).not.toBe(inodeBefore);
    expect(readFileSync(foreignTemp, "utf8")).toBe("foreign writer\n");
    const settings = JSON.parse(readFileSync(settingsFile, "utf8")) as typeof original;
    expect(settings.theme).toBe("dark");
    expect(settings.hooks.Stop[0]?.hooks?.[0]?.command).toBe("/opt/company/stop");
    expect(settings.hooks.PreToolUse).toBeUndefined();
  });

  test("uninstall uses the same settings transaction and preserves foreign hooks", async () => {
    const settingsFile = join(configDir, "settings.json");
    const runtime = join(home, ".parax", "runtime");
    mkdirSync(runtime, {recursive: true});
    const original = {
      theme: "dark",
      hooks: {
        Stop: [{matcher: "company", hooks: [{type: "command", command: "/opt/company/stop"}]}],
        PreToolUse: [{_parax_source: "parax-npm-setup", matcher: "Bash", hooks: []}],
      },
    };
    writeFileSync(settingsFile, `${JSON.stringify(original, null, 2)}\n`);
    const inodeBefore = statSync(settingsFile).ino;
    const foreignTemp = `${settingsFile}.tmp`;
    writeFileSync(foreignTemp, "foreign writer\n");
    const before = readFileSync(settingsFile, "utf8");
    const release = holdLiveLock(settingsFile);
    const uninstall = spawnCli(UNINSTALL_SOURCE, ["--force", "--keep-state"]);
    const isDone = watchExit(uninstall);

    await Bun.sleep(500);
    const finishedWhileLocked = isDone();
    const changedWhileLocked = readFileSync(settingsFile, "utf8") !== before;
    const runtimeRemovedWhileLocked = !existsSync(runtime);
    release();
    const result = await finish(uninstall);

    expect(finishedWhileLocked, "uninstall ignored the live settings lock").toBe(false);
    expect(changedWhileLocked, "uninstall rewrote settings before lock release").toBe(false);
    expect(runtimeRemovedWhileLocked, "uninstall removed targets before its settings transaction").toBe(false);
    expect(result.exitCode, result.stderr).toBe(0);
    expect(statSync(settingsFile).ino).not.toBe(inodeBefore);
    expect(readFileSync(foreignTemp, "utf8")).toBe("foreign writer\n");
    const settings = JSON.parse(readFileSync(settingsFile, "utf8")) as typeof original;
    expect(settings.theme).toBe("dark");
    expect(settings.hooks.Stop).toEqual(original.hooks.Stop);
    expect(settings.hooks.PreToolUse).toBeUndefined();
  });
});
