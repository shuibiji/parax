/**
 * @fileoverview 验证升级检查的配置、缓存、包身份和隔离状态
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter, dirname, join} from "node:path";
import {releaseServer, UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";
import {
  assertLifecycleIsolation,
  lifecycleEnvironment,
  type LifecycleEnvironment,
} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const SOURCE = join(ROOT, "bin", "parax-upgrade-check.ts");

let sandbox = "";
let home = "";
let stateRoot = "";
let fixtureRoot = UNINITIALIZED_DIR;
let binDir = "";
let server: ReturnType<typeof releaseServer>;
let requestLog = "";
let bunLog = "";
let env: LifecycleEnvironment;

beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "parax-upgrade-check-"));
  home = join(sandbox, "home");
  stateRoot = join(sandbox, "state-root-decoy");
  fixtureRoot = join(sandbox, "fixture");
  binDir = join(sandbox, "fake-bin");
  requestLog = join(sandbox, "requests");
  bunLog = join(sandbox, "bun.log");
  mkdirSync(join(fixtureRoot, "bin"), {recursive: true});
  mkdirSync(binDir, {recursive: true});
  env = lifecycleEnvironment(sandbox, {
    HOME: home,
    PARAX_STATE_ROOT: stateRoot,
    PATH: `${binDir}${delimiter}${process.env.PATH ?? ""}`,
  });
  copyFileSync(SOURCE, join(fixtureRoot, "bin", "parax-upgrade-check.ts"));
  for (const file of [
    "lib/db", "bin/parax-config.ts", "lib/file-write.ts",
    "lib/platform/host-install.ts", "lib/services/version.ts", "lib/config/settings.ts",
  ]) {
    const dst = join(fixtureRoot, file);
    mkdirSync(dirname(dst), {recursive: true});
    symlinkSync(join(ROOT, file), dst);
  }
  copyFileSync(join(ROOT, "lib/platform/upgrade-check.ts"), join(fixtureRoot, "lib/platform/upgrade-check.ts"));
  writeFileSync(
    join(fixtureRoot, "package.json"),
    '{"name":"parax-skills","version":"1.2.3"}\n',
  );

  server = releaseServer(sandbox);
  const fakeBun = join(binDir, "bun");
  writeFileSync(fakeBun, `#!/bin/sh\nprintf '%s\\n' "$*" >> "$FAKE_BUN_LOG"\nexit 91\n`);
  chmodSync(fakeBun, 0o755);
});

afterEach(() => {
  server.stop();
  rmSync(sandbox, {recursive: true, force: true});
});

/**
 * 生成升级检查子进程的隔离环境
 * @param overrides 环境变量覆盖值
 * @returns 子进程环境
 */
function childEnvironment(overrides: Record<string, string> = {}): Record<string, string> {
  if (overrides.RELEASE_FAILURE) {
    rmSync(join(sandbox, "VERSION"), {force: true});
  } else {
    writeFileSync(join(sandbox, "VERSION"), overrides.RELEASE_VERSION ?? "1.2.3");
  }
  const childEnv = {
    ...env,
    PARAX_RELEASE_BASE_URL: server.baseUrl,
    FAKE_BUN_LOG: bunLog,
    ...overrides,
  };
  assertLifecycleIsolation(sandbox, childEnv, [fixtureRoot, requestLog, bunLog]);
  return childEnv;
}

/**
 * 在隔离环境中执行升级检查
 * @param args 命令行参数
 * @param overrides 环境变量覆盖值
 * @returns 子进程结果
 */
function run(
  args: string[] = [],
  overrides: Record<string, string> = {},
): {exitCode: number; stdout: string; stderr: string} {
  const childEnv = childEnvironment(overrides);
  const p = Bun.spawnSync([process.execPath, join(fixtureRoot, "bin", "parax-upgrade-check.ts"), ...args], {
    cwd: fixtureRoot,
    env: {...process.env, ...childEnv},
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    exitCode: p.exitCode,
    stdout: p.stdout.toString(),
    stderr: p.stderr.toString(),
  };
}

/**
 * 解析状态根中的文件路径
 * @param file 状态文件名
 * @returns 状态文件路径
 */
function homeState(file: string): string {
  return join(stateRoot, file);
}

/**
 * 写入隔离状态文件
 * @param file 状态文件名
 * @param content 文件正文
 */
function writeHomeState(file: string, content: string): void {
  writeFileSync(homeState(file), content);
}

/**
 * 读取发布服务请求或本地命令的调用记录
 * @param file 调用日志路径
 * @returns 按调用顺序排列的请求路径或命令参数
 */
function invocations(file: string): string[] {
  return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean) : [];
}

/**
 * 序列化规范更新缓存
 * @param entry 缓存字段
 * @returns 带唯一末尾换行的 JSON
 */
function cacheContent(entry: Record<string, unknown>): string {
  return `${JSON.stringify({baseUrl: server.baseUrl, ...entry})}\n`;
}

describe("parax-upgrade-check with local release source and local fixture", () => {
  test("respects update_check=false without invoking the release source", () => {
    const set = Bun.spawnSync([process.execPath, join(fixtureRoot, "bin/parax-config.ts"), "set", "update_check", "false"], {env});
    expect(set.exitCode, set.stderr.toString()).toBe(0);
    const r = run([], {RELEASE_VERSION: "9.9.9"});
    expect(r).toEqual({exitCode: 0, stdout: "", stderr: ""});
    expect(invocations(bunLog)).toEqual([]);
    expect(invocations(requestLog)).toEqual([]);
    expect(existsSync(join(home, ".parax"))).toBe(false);
  });

  test.each(["invalid SQLite", "unreadable file"])("background skips %s config while force checks the release", (fault) => {
    if (fault === "invalid SQLite") {
      writeHomeState("parax.db", "{");
    } else {
      mkdirSync(homeState("parax.db"));
    }
    expect(run()).toEqual({exitCode: 0, stdout: "", stderr: ""});
    const cache = cacheContent({token: "UPGRADE_AVAILABLE", local: "1.2.3", remote: "1.4.0", ts: Date.now()});
    writeHomeState("last-update-check", cache);
    writeHomeState("just-upgraded-from", "1.1.0\n");
    expect(run()).toEqual({exitCode: 0, stdout: "", stderr: ""});
    expect(invocations(requestLog)).toEqual([]);
    expect(readFileSync(homeState("just-upgraded-from"), "utf8")).toBe("1.1.0\n");
    expect(readFileSync(homeState("last-update-check"), "utf8")).toBe(cache);
    expect(run(["--force"], {RELEASE_VERSION: "1.5.0"}).stdout).toBe("JUST_UPGRADED 1.1.0 1.2.3\nUPGRADE_AVAILABLE 1.2.3 1.5.0\n");
    expect(invocations(requestLog)).toEqual(["/latest/download/VERSION"]);
  });

  test("uses the current state root for each check after import", () => {
    const next = join(sandbox, "next");
    mkdirSync(next);
    writeHomeState("last-update-check", cacheContent({token: "UP_TO_DATE", local: "1.2.3", ts: Date.now()}));
    writeFileSync(join(next, "just-upgraded-from"), "1.1.0\n");
    writeFileSync(join(next, "update-snoozed"), `1.4.0 1 ${Math.floor(Date.now() / 1000)}\n`);
    const result = Bun.spawnSync([process.execPath, "-e", `
      import {runUpgradeCheck} from "./lib/platform/upgrade-check.ts";
      await runUpgradeCheck(false, console.warn);
      process.env.PARAX_STATE_ROOT = process.argv[1];
      await runUpgradeCheck(false, console.warn);
    `, next], {cwd: fixtureRoot, env: childEnvironment({RELEASE_VERSION: "1.4.0"})});
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    expect(result.stdout.toString()).toBe("JUST_UPGRADED 1.1.0 1.2.3\nUPGRADE_AVAILABLE 1.2.3 1.4.0\n");
    expect(invocations(requestLog)).toEqual(["/latest/download/VERSION"]);
    expect(readdirSync(next)).toEqual(["last-update-check"]);
    expect(JSON.parse(readFileSync(join(next, "last-update-check"), "utf8")).remote).toBe("1.4.0");
    expect(JSON.parse(readFileSync(homeState("last-update-check"), "utf8")).token).toBe("UP_TO_DATE");
  });

  test("skips a relative state root in the background and rejects it for snooze", () => {
    const options = {cwd: fixtureRoot, env: {...childEnvironment(), PARAX_STATE_ROOT: "relative"}};
    const command = [process.execPath, join(fixtureRoot, "bin/parax-upgrade-check.ts")];
    const background = Bun.spawnSync(command, options);
    expect(background.exitCode).toBe(0);
    expect(background.stdout.toString()).toBe("");
    expect(background.stderr.toString()).toBe("");
    const snooze = Bun.spawnSync([...command, "--snooze", "1.4.0"], options);
    expect(snooze.exitCode).not.toBe(0);
    expect(snooze.stderr.toString()).toContain("ParaX state root must be absolute");
    expect(invocations(requestLog)).toEqual([]);
    expect(existsSync(join(fixtureRoot, "relative"))).toBe(false);
  });

  test("a config path under a non-directory state root stays offline", () => {
    const path = join(sandbox, "state-file");
    writeFileSync(path, "state");
    expect(run([], {PARAX_STATE_ROOT: path, RELEASE_VERSION: "9.9.9"})).toEqual({exitCode: 0, stdout: "", stderr: ""});
    expect(invocations(requestLog)).toEqual([]);
    expect(run(["--force"], {PARAX_STATE_ROOT: path, RELEASE_VERSION: "9.9.9"}).stdout).toBe("UPGRADE_AVAILABLE 1.2.3 9.9.9\n");
    expect(invocations(requestLog)).toEqual(["/latest/download/VERSION"]);
  });

  test("startup and recovery each run without a child Bun process", () => {
    for (const [command, ...args] of [["parax-preamble-start.ts", "--host", "claude"], ["parax-context-recovery.ts", "--slug", "sandbox"], ["parax-context-recovery.ts"]] as const) {
      const result = Bun.spawnSync([process.execPath, join(ROOT, "bin", command), ...args], {
        cwd: fixtureRoot, env: {...process.env, ...childEnvironment(), PARAX_SESSION_KIND: "interactive"}, stdout: "pipe", stderr: "pipe",
      });
      expect(result.exitCode, result.stderr.toString()).toBe(0);
      expect(result.stdout.toString()).toContain(command === "parax-preamble-start.ts" ? "SESSION_KIND: interactive" : "Active decisions: []");
      expect(invocations(bunLog)).toEqual([]);
    }
  });

  test("reports usage before reading state for invalid startup or recovery arguments", () => {
    for (const [command, usage, ...args] of [
      ["parax-preamble-start.ts", "--host claude|codex|agy"],
      ["parax-preamble-start.ts", "--host claude|codex|agy", "--host", "unknown"],
      ["parax-context-recovery.ts", "[--slug <slug>] [--skip-checkpoint]", "--slug"],
    ] as const) {
      const result = Bun.spawnSync([process.execPath, join(ROOT, "bin", command), ...args], {cwd: fixtureRoot, env: childEnvironment()});
      expect(result.exitCode).toBe(1);
      expect(result.stdout.toString()).toBe("");
      expect(result.stderr.toString()).toBe(`Usage: ${command} ${usage}\n`);
    }
    expect(invocations(bunLog)).toEqual([]);
    expect(invocations(requestLog)).toEqual([]);
  });

  test("--force overrides update_check=false as an explicit user request", () => {
    const set = Bun.spawnSync([process.execPath, join(fixtureRoot, "bin/parax-config.ts"), "set", "update_check", "false"], {env});
    expect(set.exitCode, set.stderr.toString()).toBe(0);
    const r = run(["--force"], {RELEASE_VERSION: "9.9.9"});
    expect(r.exitCode).toBe(0);
    expect(r.stdout, "Manual --force was blocked by update_check=false").toBe(
      "UPGRADE_AVAILABLE 1.2.3 9.9.9\n",
    );
    expect(run()).toEqual({exitCode: 0, stdout: "", stderr: ""});
  });

  test("reports a newer release version and caches it under the state root", () => {
    const started = Date.now();
    const r = run([], {RELEASE_VERSION: "1.3.0"});
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toBe("UPGRADE_AVAILABLE 1.2.3 1.3.0\n");
    expect(invocations(requestLog)).toEqual(["/latest/download/VERSION"]);
    const cacheBytes = readFileSync(homeState("last-update-check"), "utf8");
    expect(cacheBytes.endsWith("\n")).toBe(true);
    expect(cacheBytes.endsWith("\n\n")).toBe(false);
    const cached = JSON.parse(cacheBytes) as Record<string, unknown>;
    expect(Object.keys(cached).sort()).toEqual(["baseUrl", "local", "remote", "token", "ts"]);
    expect(cached).toMatchObject({
      baseUrl: server.baseUrl,
      token: "UPGRADE_AVAILABLE",
      local: "1.2.3",
      remote: "1.3.0",
    });
    expect(cached.ts as number).toBeGreaterThanOrEqual(started);
    expect(cached.ts as number).toBeLessThanOrEqual(Date.now());
    expect(existsSync(join(home, ".parax", "last-update-check"))).toBe(false);
  });

  test("release checks use the recorded base even when the environment points elsewhere", () => {
    writeFileSync(join(fixtureRoot, ".parax-owned.json"), JSON.stringify({package: "parax-skills", host: "claude", version: "1.2.3", installation: {method: "release", baseUrl: server.baseUrl + "/"}}));
    expect(run([], {PARAX_RELEASE_BASE_URL: server.baseUrl + "/mirror", RELEASE_VERSION: "1.5.0"}).stdout).toBe("UPGRADE_AVAILABLE 1.2.3 1.5.0\n");
    expect(invocations(requestLog)).toEqual(["/latest/download/VERSION"]);
  });

  test.each(["git", "absent"])("%s ownership uses the release base from the environment", (ownership) => {
    if (ownership === "git") {
      writeFileSync(join(fixtureRoot, ".parax-owned.json"), JSON.stringify({package: "parax-skills", host: "claude", version: "1.2.3", installation: {method: "git", source: fixtureRoot}}));
    }
    expect(run([], {PARAX_RELEASE_BASE_URL: server.baseUrl + "/mirror", RELEASE_VERSION: "1.5.0"}).stdout).toBe("UPGRADE_AVAILABLE 1.2.3 1.5.0\n");
    expect(invocations(requestLog)).toEqual(["/mirror/latest/download/VERSION"]);
  });

  test("an empty release base uses the public release cache", () => {
    writeHomeState("last-update-check", cacheContent({
      baseUrl: "https://github.com/shuibiji/parax/releases", token: "UPGRADE_AVAILABLE",
      local: "1.2.3", remote: "1.4.0", ts: Date.now(),
    }));
    expect(run([], {PARAX_RELEASE_BASE_URL: ""}).stdout).toBe("UPGRADE_AVAILABLE 1.2.3 1.4.0\n");
  });

  test("a different release base invalidates a fresh cache", () => {
    writeHomeState("last-update-check", cacheContent({token: "UP_TO_DATE", baseUrl: "https://other.test", local: "1.2.3", ts: Date.now()}));
    expect(run([], {RELEASE_VERSION: "1.4.0"}).stdout).toBe("UPGRADE_AVAILABLE 1.2.3 1.4.0\n");
    expect(invocations(requestLog)).toEqual(["/latest/download/VERSION"]);
  });

  test("fresh cache takes precedence over the release source and malformed cache falls back to it", () => {
    writeHomeState("last-update-check", JSON.stringify({ts: Date.now(), local: "1.2.3", token: "UP_TO_DATE", baseUrl: server.baseUrl}) + "\n");
    expect(run([], {RELEASE_VERSION: "9.9.9"}).stdout).toBe("");
    expect(invocations(requestLog)).toEqual([]);

    writeHomeState("last-update-check", "{malformed\n");
    expect(run([], {RELEASE_VERSION: "1.4.0"}).stdout).toBe("UPGRADE_AVAILABLE 1.2.3 1.4.0\n");
    expect(invocations(requestLog)).toEqual(["/latest/download/VERSION"]);
  });

  test("rejects noncanonical cache bytes and closed-schema mutations", () => {
    const now = Date.now();
    const mutations = [
      cacheContent({token: "UP_TO_DATE", local: "1.2.3", ts: now}).trimEnd(),
      cacheContent({token: "UP_TO_DATE", local: "1.2.3", ts: now}).replace("\n", "\r\n"),
      cacheContent({token: "UP_TO_DATE", local: "1.2.3", ts: now}).replace(",", ",\n"),
      cacheContent({token: "UP_TO_DATE", local: "1.2.3", ts: now, extra: true}),
      cacheContent({token: "UPGRADE_AVAILABLE", local: "1.2.3", ts: now}),
      cacheContent({token: "UP_TO_DATE", local: "1.2.3", remote: "1.4.0", ts: now}),
      cacheContent({token: "UP_TO_DATE", local: "1.2.3", ts: String(now)}),
      cacheContent({token: "UNKNOWN", local: "1.2.3", ts: now}),
      cacheContent({token: "UP_TO_DATE", local: "01.2.3", ts: now}),
    ];

    for (const mutation of mutations) {
      writeHomeState("last-update-check", mutation);
      rmSync(requestLog, {force: true});
      const result = run([], {RELEASE_VERSION: "1.4.0"});
      expect(result.stdout).toBe("UPGRADE_AVAILABLE 1.2.3 1.4.0\n");
      expect(invocations(requestLog)).toEqual([
        "/latest/download/VERSION",
      ]);
      const repaired = readFileSync(homeState("last-update-check"), "utf8");
      expect(repaired.endsWith("\n")).toBe(true);
      expect(Object.keys(JSON.parse(repaired)).sort()).toEqual(["baseUrl", "local", "remote", "token", "ts"]);
    }
  });

  test.each([
    ["UP_TO_DATE", 60], ["CHECK_FAILED", 10], ["UPGRADE_AVAILABLE", 720],
  ] as const)("expired or version-mismatched %s caches are queried again", (token, minutes) => {
    for (const [local, ts] of [["1.2.3", Date.now() - (minutes + 1) * 60_000], ["1.2.2", Date.now()]] as const) {
      writeHomeState("last-update-check", cacheContent({token, local, ...(token === "UPGRADE_AVAILABLE" ? {remote: "1.3.0"} : {}), ts}));
      rmSync(requestLog, {force: true});
      const result = run([], {RELEASE_VERSION: "1.4.0"});
      expect(invocations(requestLog), `${server.baseUrl} ${local}: ${result.stderr}`).toEqual(["/latest/download/VERSION"]);
      expect(result).toEqual({exitCode: 0, stdout: "UPGRADE_AVAILABLE 1.2.3 1.4.0\n", stderr: ""});
    }
  });

  test.each([[1, 86400], [2, 172800], [3, 604800]] as const)("snooze level %s expires at its recorded duration", (level, duration) => {
    writeHomeState("last-update-check", cacheContent({token: "UPGRADE_AVAILABLE", local: "1.2.3", remote: "1.3.0", ts: Date.now()}));
    writeHomeState("update-snoozed", `1.3.0 ${level} ${Math.floor(Date.now() / 1000) - (duration - 60)}\n`);
    expect(run()).toEqual({exitCode: 0, stdout: "", stderr: ""});
    writeHomeState("update-snoozed", `1.3.0 ${level} ${Math.floor(Date.now() / 1000) - duration - 1}\n`);
    expect(run().stdout).toBe("UPGRADE_AVAILABLE 1.2.3 1.3.0\n");
    expect(invocations(requestLog)).toEqual([]);
  });

  test("snooze suppresses a cached upgrade until the version changes or expires", () => {
    writeHomeState("last-update-check", cacheContent({
      token: "UPGRADE_AVAILABLE",
      local: "1.2.3",
      remote: "1.3.0",
      ts: Date.now(),
    }));
    writeHomeState("update-snoozed", `1.3.0 1 ${Math.floor(Date.now() / 1000)}\n`);
    expect(run().stdout).toBe("");

    writeHomeState("update-snoozed", `1.2.9 1 ${Math.floor(Date.now() / 1000)}\n`);
    expect(run().stdout).toBe("UPGRADE_AVAILABLE 1.2.3 1.3.0\n");
    expect(invocations(requestLog)).toEqual([]);
  });

  test("writes and increments canonical snooze state through the production CLI", () => {
    const first = run(["--snooze", "1.3.0"]);
    expect(first.exitCode).toBe(0);
    expect(first.stdout).toBe("SNOOZED 1.3.0 1 86400\n");
    const firstBytes = readFileSync(homeState("update-snoozed"), "utf8");
    expect(firstBytes).toMatch(/^1\.3\.0 1 (0|[1-9]\d*)\n$/);
    expect(invocations(requestLog)).toEqual([]);
    expect(invocations(bunLog)).toEqual([]);

    const second = run(["--snooze", "1.3.0"]);
    expect(second.stdout).toBe("SNOOZED 1.3.0 2 172800\n");
    expect(readFileSync(homeState("update-snoozed"), "utf8"))
      .toMatch(/^1\.3\.0 2 (0|[1-9]\d*)\n$/);

    const nextVersion = run(["--snooze", "1.4.0"]);
    expect(nextVersion.stdout).toBe("SNOOZED 1.4.0 1 86400\n");
    expect(readFileSync(homeState("update-snoozed"), "utf8"))
      .toMatch(/^1\.4\.0 1 (0|[1-9]\d*)\n$/);
  });

  test("serializes concurrent snooze writes without leaving transaction files", async () => {
    const childEnv = childEnvironment();
    const children = Array.from({length: 5}, () => Bun.spawn([
      process.execPath,
      join(fixtureRoot, "bin", "parax-upgrade-check.ts"),
      "--snooze",
      "1.3.0",
    ], {
      cwd: fixtureRoot,
      env: {...process.env, ...childEnv},
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    }));
    const results = await Promise.all(children.map(async (child) => {
      const [exitCode, stdout, stderr] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ]);
      return {exitCode, stdout, stderr};
    }));

    expect(results.every((result) => result.exitCode === 0), JSON.stringify(results)).toBe(true);
    expect(results.map(result => result.stdout).sort()).toEqual([
      "SNOOZED 1.3.0 1 86400\n",
      "SNOOZED 1.3.0 2 172800\n",
      "SNOOZED 1.3.0 3 604800\n",
      "SNOOZED 1.3.0 3 604800\n",
      "SNOOZED 1.3.0 3 604800\n",
    ]);
    expect(readFileSync(homeState("update-snoozed"), "utf8"))
      .toMatch(/^1\.3\.0 3 (0|[1-9]\d*)\n$/);
    expect(readdirSync(stateRoot).some((name) => name.includes(".tmp") || name.endsWith(".lock")))
      .toBe(false);
  });

  test("rejects noncanonical snooze bytes without suppressing an upgrade", () => {
    writeHomeState("last-update-check", cacheContent({
      token: "UPGRADE_AVAILABLE",
      local: "1.2.3",
      remote: "1.3.0",
      ts: Date.now(),
    }));
    const epoch = Math.floor(Date.now() / 1000);
    const mutations = [
      `1.3.0 1 ${epoch}`,
      `1.3.0 1 ${epoch}\r\n`,
      `1.3.0 0 ${epoch}\n`,
      `1.3.0 4 ${epoch}\n`,
      `1.3.0 1 0${epoch}\n`,
      `1.3.0 1 ${epoch} extra\n`,
      `01.3.0 1 ${epoch}\n`,
      `1.3.0 1 ${epoch}\n\n`,
    ];

    for (const mutation of mutations) {
      writeHomeState("update-snoozed", mutation);
      expect(run().stdout).toBe("UPGRADE_AVAILABLE 1.2.3 1.3.0\n");
    }
  });

  test("consumes a valid just-upgraded marker before a fresh cache short-circuits", () => {
    writeHomeState("just-upgraded-from", "1.1.0\n");
    writeHomeState("update-snoozed", `1.3.0 3 ${Math.floor(Date.now() / 1000)}\n`);
    writeHomeState("last-update-check", cacheContent({token: "UP_TO_DATE", local: "1.2.3", ts: Date.now()}));

    const r = run([], {RELEASE_VERSION: "9.9.9"});
    expect(r.stdout).toBe("JUST_UPGRADED 1.1.0 1.2.3\n");
    expect(existsSync(homeState("just-upgraded-from"))).toBe(false);
    expect(existsSync(homeState("update-snoozed"))).toBe(false);
    expect(invocations(requestLog)).toEqual([]);
  });

  test("consumes malformed just-upgraded markers without presenting partial values", () => {
    writeHomeState("last-update-check", cacheContent({
      token: "UP_TO_DATE",
      local: "1.2.3",
      ts: Date.now(),
    }));
    const mutations = [
      "1.1.0",
      "1.1.0\r\n",
      "1.1.0\n\n",
      " 1.1.0\n",
      "01.1.0\n",
      "1.1\n",
    ];

    for (const mutation of mutations) {
      writeHomeState("just-upgraded-from", mutation);
      expect(run().stdout).toBe("");
      expect(existsSync(homeState("just-upgraded-from"))).toBe(false);
    }
  });

  test("--force clears cache and snooze before consulting the local release source", () => {
    writeHomeState("last-update-check", cacheContent({token: "UP_TO_DATE", local: "1.2.3", ts: Date.now()}));
    writeHomeState("update-snoozed", `1.3.0 1 ${Math.floor(Date.now() / 1000)}\n`);

    const r = run(["--force"], {RELEASE_VERSION: "1.3.0"});
    expect(r.stdout).toBe("UPGRADE_AVAILABLE 1.2.3 1.3.0\n");
    expect(invocations(requestLog)).toEqual(["/latest/download/VERSION"]);
    expect(existsSync(homeState("update-snoozed"))).toBe(false);
  });

  test("an unknown argument is rejected instead of silently accepted", () => {
    const cache = cacheContent({token: "UP_TO_DATE", local: "1.2.3", ts: Date.now()});
    writeHomeState("last-update-check", cache);
    writeHomeState("update-snoozed", "sentinel\n");

    const r = run(["--bogus"], {RELEASE_VERSION: "9.9.9"});
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('unknown argument "--bogus"');
    expect(readFileSync(homeState("last-update-check"), "utf8")).toBe(cache);
    expect(readFileSync(homeState("update-snoozed"), "utf8")).toBe("sentinel\n");
    expect(invocations(requestLog)).toEqual([]);
  });

  test("--help prints usage and touches nothing", () => {
    const r = run(["--help"]);
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toContain("Usage: parax-upgrade-check");
    expect(invocations(requestLog)).toEqual([]);
  });

  test("records silent release source failures separately from up-to-date results", () => {
    const failed = run([], {RELEASE_FAILURE: "1"});
    expect(failed).toEqual({exitCode: 0, stdout: "", stderr: ""});
    expect(JSON.parse(readFileSync(homeState("last-update-check"), "utf8"))).toMatchObject({
      token: "CHECK_FAILED",
      local: "1.2.3",
    });

    expect(run(["--force"], {RELEASE_FAILURE: "1"})).toEqual({
      exitCode: 0, stdout: "", stderr: "parax-upgrade-check: HTTP 404\n",
    });
    rmSync(homeState("last-update-check"), {force: true});
    const malformed = run([], {RELEASE_VERSION: "latest"});
    expect(malformed).toEqual({exitCode: 0, stdout: "", stderr: ""});
    expect(JSON.parse(readFileSync(homeState("last-update-check"), "utf8")).token).toBe("CHECK_FAILED");
  });

  test.each(['{"name":"other-package","version":"1.2.3"}', '{"name":"parax-skills","version":"latest"}', '{"name":"parax-skills","version":"1.2.3",}'])("invalid local manifest %s leaves notices and cache alone", (manifest) => {
    writeFileSync(join(fixtureRoot, "package.json"), manifest);
    expect(run()).toEqual({exitCode: 0, stdout: "", stderr: ""});
    expect(existsSync(homeState("last-update-check"))).toBe(false);
    const cache = cacheContent({token: "UPGRADE_AVAILABLE", local: "1.2.3", remote: "1.4.0", ts: Date.now()});
    writeHomeState("last-update-check", cache);
    writeHomeState("just-upgraded-from", "1.1.0\n");
    expect(run()).toEqual({exitCode: 0, stdout: "", stderr: ""});
    const forced = run(["--force"]);
    expect(forced.stdout).toBe("");
    expect(forced.stderr).toContain("local package:");
    expect(readFileSync(homeState("just-upgraded-from"), "utf8")).toBe("1.1.0\n");
    expect(readFileSync(homeState("last-update-check"), "utf8")).toBe(cache);
    expect(invocations(requestLog)).toEqual([]);
  });

  test("reuses failed-check caches for ten minutes", () => {
    writeHomeState("last-update-check", cacheContent({
      token: "CHECK_FAILED", local: "1.2.3", ts: Date.now() - 9 * 60_000,
    }));
    const r = run([], {RELEASE_VERSION: "1.3.0"});
    expect(r.stdout).toBe("");
    expect(invocations(requestLog), "Fresh failed-check cache still queried the release source").toEqual([]);
  });

  test.each(["UP_TO_DATE", "CHECK_FAILED", "UPGRADE_AVAILABLE"])("future %s cache times do not suppress a new query", (token) => {
    writeHomeState("last-update-check", cacheContent({
      token, local: "1.2.3", ...(token === "UPGRADE_AVAILABLE" ? {remote: "1.3.0"} : {}), ts: Date.now() + 60_000,
    }));
    expect(run([], {RELEASE_VERSION: "1.4.0"}).stdout).toBe("UPGRADE_AVAILABLE 1.2.3 1.4.0\n");
    expect(invocations(requestLog)).toEqual(["/latest/download/VERSION"]);
  });

  test("reports a cache write failure without losing the actual newer version", () => {
    mkdirSync(homeState("last-update-check"));
    const result = run([], {RELEASE_VERSION: "1.4.0"});
    expect(result.stdout).toBe("UPGRADE_AVAILABLE 1.2.3 1.4.0\n");
    expect(result.stderr).toBe("");
    const forced = run(["--force"], {RELEASE_VERSION: "1.4.0"});
    expect(forced.exitCode).toBe(0);
    expect(forced.stdout).toBe("UPGRADE_AVAILABLE 1.2.3 1.4.0\n");
    expect(forced.stderr).toContain("cache was not saved");
  });

  test("force bypasses residual cache and snooze after cleanup fails", () => {
    writeHomeState("last-update-check", cacheContent({token: "UP_TO_DATE", local: "1.2.3", ts: Date.now()}));
    writeHomeState("update-snoozed", `1.4.0 1 ${Math.floor(Date.now() / 1000)}\n`);
    const preload = join(sandbox, "cleanup-failure.ts");
    const applied = join(sandbox, "FAULT_APPLIED");
    writeFileSync(preload, `
import {mock} from "bun:test";
import * as fs from "node:fs";
const original = {...fs};
mock.module("node:fs", () => ({...original, rmSync: (...args) => {
  if (args[0] === ${JSON.stringify(homeState("last-update-check"))}) {
    original.writeFileSync(${JSON.stringify(applied)}, "applied");
    throw new Error("fixture cleanup failure");
  }
  return original.rmSync(...args);
}}));
`);
    const result = Bun.spawnSync([process.execPath, "--preload", preload, join(fixtureRoot, "bin", "parax-upgrade-check.ts"), "--force"], {
      cwd: fixtureRoot, env: {...process.env, ...childEnvironment({RELEASE_VERSION: "1.4.0"})}, stdout: "pipe", stderr: "pipe",
    });
    expect(existsSync(applied)).toBe(true);
    expect(result.stdout.toString()).toBe("UPGRADE_AVAILABLE 1.2.3 1.4.0\n");
    expect(result.stderr.toString()).toContain("cleanup failed: fixture cleanup failure");
    expect(invocations(requestLog)).toEqual(["/latest/download/VERSION"]);
  });

  test("force reports a consumed upgrade notice even when snooze cleanup fails", () => {
    writeHomeState("just-upgraded-from", "1.1.0\n");
    mkdirSync(homeState("update-snoozed"));
    const result = run(["--force"], {RELEASE_VERSION: "1.4.0"});
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("JUST_UPGRADED 1.1.0 1.2.3\nUPGRADE_AVAILABLE 1.2.3 1.4.0\n");
    expect(result.stderr).toContain("upgrade notice cleanup failed");
    expect(result.stderr).toContain("update-snoozed");
    expect(existsSync(homeState("just-upgraded-from"))).toBe(false);
  });

  test("consumes a prior upgrade notice and still reports the next release", () => {
    writeHomeState("just-upgraded-from", "1.1.0\n");
    const result = run([], {RELEASE_VERSION: "1.4.0"});
    expect(result.stdout).toBe("JUST_UPGRADED 1.1.0 1.2.3\nUPGRADE_AVAILABLE 1.2.3 1.4.0\n");
    expect(existsSync(homeState("just-upgraded-from"))).toBe(false);
  });

  test.each(["1.2.3", "1.2.2", "0.9.0"])("does not offer a downgrade to %s", (version) => {
    expect(run([], {RELEASE_VERSION: version}).stdout).toBe("");
    expect(JSON.parse(readFileSync(homeState("last-update-check"), "utf8")).token).toBe("UP_TO_DATE");
  });
});
