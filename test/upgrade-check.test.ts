/**
 * @fileoverview 验证升级检查的配置、缓存、包身份和隔离状态
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter, join} from "node:path";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";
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
let npmLog = "";
let bunLog = "";
let env: LifecycleEnvironment;

beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "parax-upgrade-check-"));
  home = join(sandbox, "home");
  stateRoot = join(sandbox, "state-root-decoy");
  fixtureRoot = join(sandbox, "fixture");
  binDir = join(sandbox, "fake-bin");
  npmLog = join(sandbox, "npm.log");
  bunLog = join(sandbox, "bun.log");
  mkdirSync(join(fixtureRoot, "bin"), {recursive: true});
  mkdirSync(home, {recursive: true});
  mkdirSync(stateRoot, {recursive: true});
  mkdirSync(binDir, {recursive: true});
  env = lifecycleEnvironment(sandbox, {
    HOME: home,
    PARAX_STATE_ROOT: stateRoot,
    PATH: `${binDir}${delimiter}${process.env.PATH ?? ""}`,
  });
  copyFileSync(SOURCE, join(fixtureRoot, "bin", "parax-upgrade-check.ts"));
  // 包描述用于确认远端条目与本地包身份一致
  writeFileSync(
    join(fixtureRoot, "package.json"),
    '{"name":"parax-fixture","version":"1.2.3","description":"fixture pkg"}\n',
  );

  const fakeNpm = join(binDir, "npm");
  // 假 npm 按查询字段返回包描述或版本
  writeFileSync(
    fakeNpm,
    `#!/bin/sh\nprintf '%s\\n' "$*" >> "$FAKE_NPM_LOG"\nif [ "\${FAKE_NPM_FAIL:-0}" = 1 ]; then exit 1; fi\ncase "$*" in\n  *description*) printf '%s\\n' "\${FAKE_NPM_DESCRIPTION-fixture pkg}" ;;\n  *) printf '%s\\n' "$FAKE_NPM_VERSION" ;;\nesac\n`,
  );
  chmodSync(fakeNpm, 0o755);

  const fakeBun = join(binDir, "bun");
  writeFileSync(fakeBun, `#!/bin/sh\nprintf '%s\\n' "$*" >> "$FAKE_BUN_LOG"\nif [ "\${FAKE_BUN_FAIL:-0}" = 1 ]; then exit 1; fi\nprintf '%s' "$FAKE_CONFIG_VALUE"\n`);
  chmodSync(fakeBun, 0o755);
});

afterEach(() => {
  rmSync(sandbox, {recursive: true, force: true});
});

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
  const childEnv = {
    ...env,
    FAKE_NPM_LOG: npmLog,
    FAKE_BUN_LOG: bunLog,
    FAKE_NPM_VERSION: "1.2.3",
    FAKE_CONFIG_VALUE: "true",
    ...overrides,
  };
  assertLifecycleIsolation(sandbox, childEnv, [fixtureRoot, npmLog, bunLog]);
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
  mkdirSync(stateRoot, {recursive: true});
  writeFileSync(homeState(file), content);
}

/**
 * 读取假命令调用记录
 * @param file 调用日志路径
 * @returns 每次调用的参数行
 */
function invocations(file: string): string[] {
  return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean) : [];
}

describe("parax-upgrade-check with fake registry and local fixture", () => {
  test("respects update_check=false without invoking the registry", () => {
    const r = run([], {FAKE_CONFIG_VALUE: "false", FAKE_NPM_VERSION: "9.9.9"});
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toBe("");
    expect(invocations(bunLog)).toEqual([`${join(fixtureRoot, "bin", "parax-config.ts")} get update_check`]);
    expect(invocations(npmLog)).toEqual([]);
    expect(existsSync(join(home, ".parax"))).toBe(false);
  });

  test("--force overrides update_check=false as an explicit user request", () => {
    // 显式强制检查不受自动检查偏好限制
    const r = run(["--force"], {FAKE_CONFIG_VALUE: "false", FAKE_NPM_VERSION: "9.9.9"});
    expect(r.exitCode).toBe(0);
    expect(r.stdout, "Manual --force was blocked by update_check=false").toBe(
      "UPGRADE_AVAILABLE 1.2.3 9.9.9\n",
    );
  });

  test("reports a newer fake registry version and caches it under the state root", () => {
    const r = run([], {FAKE_NPM_VERSION: "1.3.0"});
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toBe("UPGRADE_AVAILABLE 1.2.3 1.3.0\n");
    expect(invocations(npmLog)).toEqual(["view parax-fixture description", "view parax-fixture version"]);
    expect(JSON.parse(readFileSync(homeState("last-update-check"), "utf8"))).toMatchObject({
      token: "UPGRADE_AVAILABLE",
      local: "1.2.3",
      remote: "1.3.0",
    });
    // 缓存只写入显式状态根
    expect(existsSync(join(home, ".parax", "last-update-check"))).toBe(false);
  });

  test("fresh cache takes precedence over the registry and malformed cache falls back to it", () => {
    writeHomeState("last-update-check", JSON.stringify({token: "UP_TO_DATE", local: "1.2.3", ts: Date.now()}));
    expect(run([], {FAKE_NPM_VERSION: "9.9.9"}).stdout).toBe("");
    expect(invocations(npmLog)).toEqual([]);

    writeHomeState("last-update-check", "{malformed");
    expect(run([], {FAKE_NPM_VERSION: "1.4.0"}).stdout).toBe("UPGRADE_AVAILABLE 1.2.3 1.4.0\n");
    expect(invocations(npmLog)).toEqual(["view parax-fixture description", "view parax-fixture version"]);
  });

  test("snooze suppresses a cached upgrade until the version changes or expires", () => {
    writeHomeState("last-update-check", JSON.stringify({
      token: "UPGRADE_AVAILABLE",
      local: "1.2.3",
      remote: "1.3.0",
      ts: Date.now(),
    }));
    writeHomeState("update-snoozed", `1.3.0 1 ${Math.floor(Date.now() / 1000)}\n`);
    expect(run().stdout).toBe("");
    expect(invocations(npmLog)).toEqual([]);

    writeHomeState("update-snoozed", `1.2.9 1 ${Math.floor(Date.now() / 1000)}\n`);
    expect(run().stdout).toBe("UPGRADE_AVAILABLE 1.2.3 1.3.0\n");
  });

  test("consumes a valid just-upgraded marker before a fresh cache short-circuits", () => {
    writeHomeState("just-upgraded-from", "1.1.0\n");
    writeHomeState("update-snoozed", `1.3.0 3 ${Math.floor(Date.now() / 1000)}\n`);
    writeHomeState("last-update-check", JSON.stringify({token: "UP_TO_DATE", local: "1.2.3", ts: Date.now()}));

    const r = run([], {FAKE_NPM_VERSION: "9.9.9"});
    expect(r.stdout).toBe("JUST_UPGRADED 1.1.0 1.2.3\n");
    expect(existsSync(homeState("just-upgraded-from"))).toBe(false);
    expect(existsSync(homeState("update-snoozed"))).toBe(false);
    expect(invocations(npmLog)).toEqual([]);
  });

  test("--force clears cache and snooze before consulting the fake registry", () => {
    writeHomeState("last-update-check", JSON.stringify({token: "UP_TO_DATE", local: "1.2.3", ts: Date.now()}));
    writeHomeState("update-snoozed", `1.3.0 1 ${Math.floor(Date.now() / 1000)}\n`);

    const r = run(["--force"], {FAKE_NPM_VERSION: "1.3.0"});
    expect(r.stdout).toBe("UPGRADE_AVAILABLE 1.2.3 1.3.0\n");
    expect(invocations(npmLog)).toEqual(["view parax-fixture description", "view parax-fixture version"]);
    expect(existsSync(homeState("update-snoozed"))).toBe(false);
  });

  test("an unknown argument is rejected instead of silently accepted", () => {
    const cache = JSON.stringify({token: "UP_TO_DATE", local: "1.2.3", ts: Date.now()});
    writeHomeState("last-update-check", cache);
    writeHomeState("update-snoozed", "sentinel\n");

    const r = run(["--bogus"], {FAKE_NPM_VERSION: "9.9.9"});
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('unknown argument "--bogus"');
    // 拒绝之后什么都不该动:既没清缓存/snooze,也没去问远端
    expect(readFileSync(homeState("last-update-check"), "utf8")).toBe(cache);
    expect(readFileSync(homeState("update-snoozed"), "utf8")).toBe("sentinel\n");
    expect(invocations(npmLog)).toEqual([]);
  });

  test("--help prints usage and touches nothing", () => {
    const r = run(["--help"]);
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toContain("Usage: parax-upgrade-check");
    expect(invocations(npmLog)).toEqual([]);
  });

  test("state honours PARAX_STATE_ROOT and stays out of HOME/.parax", () => {
    const r = run([], {FAKE_NPM_VERSION: "1.3.0"});
    expect(r.exitCode).toBe(0);
    expect(existsSync(join(stateRoot, "last-update-check"))).toBe(true);
    expect(existsSync(join(home, ".parax", "last-update-check"))).toBe(false);
  });

  test("records silent registry failures separately from up-to-date results", () => {
    // 网络失败保持静默但使用独立缓存状态
    const failed = run([], {FAKE_NPM_FAIL: "1"});
    expect(failed.exitCode).toBe(0);
    expect(failed.stdout).toBe("");
    expect(JSON.parse(readFileSync(homeState("last-update-check"), "utf8"))).toMatchObject({
      token: "CHECK_FAILED",
      local: "1.2.3",
    });

    rmSync(homeState("last-update-check"), {force: true});
    const malformed = run([], {FAKE_NPM_VERSION: "latest"});
    expect(malformed.stdout).toBe("");
    expect(JSON.parse(readFileSync(homeState("last-update-check"), "utf8")).token).toBe("CHECK_FAILED");
  });

  test("records package identity mismatches separately from up-to-date results", () => {
    // 身份不符属于稳定状态并沿用常规缓存期限
    const r = run([], {FAKE_NPM_DESCRIPTION: "> parallel exec", FAKE_NPM_VERSION: "9.9.9"});
    expect(r.stdout).toBe("");
    expect(JSON.parse(readFileSync(homeState("last-update-check"), "utf8")).token)
      .toBe("IDENTITY_MISMATCH");
  });

  test("expires failed-check caches after ten minutes", () => {
    writeHomeState("last-update-check", JSON.stringify({
      token: "CHECK_FAILED", local: "1.2.3", ts: Date.now() - 11 * 60_000,
    }));
    const r = run([], {FAKE_NPM_VERSION: "1.3.0"});
    expect(r.stdout, "Expired failed-check cache did not retry the registry")
      .toBe("UPGRADE_AVAILABLE 1.2.3 1.3.0\n");
    // 直接核对身份查询与版本查询都已执行
    expect(invocations(npmLog), "Upgrade output did not come from a real registry query")
      .toEqual(["view parax-fixture description", "view parax-fixture version"]);
  });

  test("reuses failed-check caches for ten minutes", () => {
    // 缓存有效时不重复查询仍不可用的网络
    writeHomeState("last-update-check", JSON.stringify({
      token: "CHECK_FAILED", local: "1.2.3", ts: Date.now() - 60_000,
    }));
    const r = run([], {FAKE_NPM_VERSION: "1.3.0"});
    expect(r.stdout).toBe("");
    expect(invocations(npmLog), "Fresh failed-check cache still queried the registry").toEqual([]);
  });

  test("ignores a same-name package with a different description without querying version", () => {
    // 身份不符时不查询或缓存其他包的版本
    const r = run([], {FAKE_NPM_DESCRIPTION: "> parallel exec", FAKE_NPM_VERSION: "9.9.9"});
    expect(r.stdout.trim()).toBe("");
    // 身份不符时省略版本查询
    expect(invocations(npmLog)).toEqual(["view parax-fixture description"]);
  });

  test("ignores an unpublished package with an empty description", () => {
    const r = run([], {FAKE_NPM_DESCRIPTION: "", FAKE_NPM_VERSION: "9.9.9"});
    expect(r.stdout.trim()).toBe("");
  });
});
