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
  // description 是身份校验的判据(bin/parax-upgrade-check.ts 的 remoteVersion):
  // npm 上叫 parax 的包是别人的,远端 description 不等于本地就不报升级。
  // fixture 不带这个字段的话,检测会在查版本之前就退空 —— 一条 npm 都不会调。
  writeFileSync(
    join(fixtureRoot, "package.json"),
    '{"name":"parax-fixture","version":"1.2.3","description":"fixture pkg"}\n',
  );

  const fakeNpm = join(binDir, "npm");
  // 按字段作答:身份校验先问 description,通过了才问 version。
  // FAKE_NPM_DESCRIPTION 默认与 fixture 的 description 一致(即"是同一个包")。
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

/** 状态文件的真实落点:PARAX_STATE_ROOT 覆盖 HOME/.parax(与其余三个命令同约定)。 */
function homeState(file: string): string {
  return join(stateRoot, file);
}

function writeHomeState(file: string, content: string): void {
  mkdirSync(stateRoot, {recursive: true});
  writeFileSync(homeState(file), content);
}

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

  test("★ --force 是用户显式请求，不受 update_check=false 压制", () => {
    // 「Never ask again」那一档写的就是 `parax-config set update_check false`
    // (skills/parax-upgrade/SKILL.md.tmpl 的 Step 1)。而 --force 只删缓存和 snooze,
    // 紧接着的 updateCheckEnabled() 仍会把它挡回去 —— 于是用户选过一次「别再问我」,
    // 此后**手动**敲 /parax-upgrade 也永远升不了级,连 --force 都救不回来。
    // update_check 管的是「要不要自动去查」;手动调用是显式意图,不该被它压制。
    const r = run(["--force"], {FAKE_CONFIG_VALUE: "false", FAKE_NPM_VERSION: "9.9.9"});
    expect(r.exitCode).toBe(0);
    expect(r.stdout, "手动 --force 被 update_check=false 挡住了 —— 这是升级死路").toBe(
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
    // 缓存落在状态根,不落进 HOME/.parax——后者是这条命令以前写死的位置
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

  test("★ 检查失败保持沉默，但不许被记成「已是最新」", () => {
    // 旧契约把一次**失败的**检查按 UP_TO_DATE 缓存 60 分钟:网络抖一下,升级检查
    // 就哑一小时,而缓存上白纸黑字写着"已最新" —— 事后连"发生过失败"都查不出来,
    // 散文那边也就顺理成章地把无输出报成"你已是最新"(那条已在 890b860 改掉)。
    // 现在拆成两个 token,输出仍然是沉默(网络问题不该打扰用户)。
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

  test("★ 身份不符记成 IDENTITY_MISMATCH，与「已是最新」分开", () => {
    // 这一档是稳定状态(npm 上的 parax 是别人的包),不是暂时故障 —— 所以它
    // 保持 60 分钟的缓存节奏,不多打 registry;但它同样不是"已是最新"。
    const r = run([], {FAKE_NPM_DESCRIPTION: "> parallel exec", FAKE_NPM_VERSION: "9.9.9"});
    expect(r.stdout).toBe("");
    expect(JSON.parse(readFileSync(homeState("last-update-check"), "utf8")).token)
      .toBe("IDENTITY_MISMATCH");
  });

  test("★ 失败缓存 10 分钟就过期，不像「已最新」压满 60 分钟", () => {
    writeHomeState("last-update-check", JSON.stringify({
      token: "CHECK_FAILED", local: "1.2.3", ts: Date.now() - 11 * 60_000,
    }));
    const r = run([], {FAKE_NPM_VERSION: "1.3.0"});
    expect(r.stdout, "失败缓存过期后没有重试 —— 网络恢复了也发现不了新版")
      .toBe("UPGRADE_AVAILABLE 1.2.3 1.3.0\n");
    // 只看 stdout 是间接的:直接确认它真去打了 registry(身份先问 description,再问 version)。
    expect(invocations(npmLog), "输出对了但没真去查 —— 那是从别处拿到的数")
      .toEqual(["view parax-fixture description", "view parax-fixture version"]);
  });

  test("★ 失败缓存 10 分钟内保持沉默，不反复打 registry", () => {
    // 另一头:网络断着的时候不该每跑一个技能就重试一次。
    writeHomeState("last-update-check", JSON.stringify({
      token: "CHECK_FAILED", local: "1.2.3", ts: Date.now() - 60_000,
    }));
    const r = run([], {FAKE_NPM_VERSION: "1.3.0"});
    expect(r.stdout).toBe("");
    expect(invocations(npmLog), "失败缓存还新鲜时仍然去打了 registry").toEqual([]);
  });

  test("远端是同名的别人的包(description 不同) → 不报升级,也不去问版本", () => {
    // 这条是本项目 2026-07-30 的真实处境:npm 上的 parax 是别人的
    // ("> parallel exec"),本地 0.1.0.0 恒小于它的 1.6.0。没有身份校验时
    // 开场白每次都提示升级,用户一同意就把陌生包装进全局,而插件一点没升。
    const r = run([], {FAKE_NPM_DESCRIPTION: "> parallel exec", FAKE_NPM_VERSION: "9.9.9"});
    expect(r.stdout.trim()).toBe("");
    // 身份都不对,连版本都不该去问 —— 省一次网络往返,也别让缓存记下别人的版本号。
    expect(invocations(npmLog)).toEqual(["view parax-fixture description"]);
  });

  test("远端 description 为空(未发布) → 不报升级", () => {
    const r = run([], {FAKE_NPM_DESCRIPTION: "", FAKE_NPM_VERSION: "9.9.9"});
    expect(r.stdout.trim()).toBe("");
  });
});
