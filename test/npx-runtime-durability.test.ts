/**
 * @fileoverview 验证一次性 npx 安装在缓存删除后仍可持续运行
 */
// 层级：gate · 成本：免费 · 方法：隔离 HOME 中运行真实 tarball 和 npx
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {
    existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {chromium} from "playwright";
import {PACK_INSTALL_TIMEOUT_MS, UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";
import {lifecycleEnvironment, type LifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const PACKAGE_METADATA = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
    name: string;
    version: string;
};
const PACKAGE_NAME = PACKAGE_METADATA.name;
const BROWSER_EXECUTABLE = process.env.PARAX_BROWSER_EXECUTABLE_PATH
    ?? Bun.which("google-chrome")
    ?? Bun.which("chromium")
    ?? Bun.which("chromium-browser")
    ?? chromium.executablePath();
type Result = {exitCode: number; stdout: string; stderr: string};

let sandbox = "";
let home = "";
let npmCache = UNINITIALIZED_DIR;
let env: LifecycleEnvironment;
let npxResult: Result = {exitCode: -1, stdout: "", stderr: "npx did not run"};
let npxRepeatResult: Result = {exitCode: -1, stdout: "", stderr: "npx repeat did not run"};
let runtimeProbe: Result = {exitCode: -1, stdout: "", stderr: "runtime probe did not run"};
let browserProbe: Result = {exitCode: -1, stdout: "", stderr: "browser probe did not run"};
let configBeforeRepeat = "";
let configAfterRepeat = "";
let cachedPackages: string[] = [];
let beforeHead = "";
let afterHead = "";
let beforeRefs = "";
let afterRefs = "";
let beforeStatus = "";
let afterStatus = "";

/**
 * 在隔离环境中运行命令
 * @param command 命令及参数
 * @param cwd 工作目录
 * @returns 命令结果
 */
function run(command: string[], cwd: string): Result {
    const child = Bun.spawnSync(command, {
        cwd,
        env: {
            ...process.env,
            ...env,
        },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        exitCode: child.exitCode,
        stdout: child.stdout.toString(),
        stderr: child.stderr.toString(),
    };
}

/**
 * 在真实仓库运行只读 Git 命令
 * @param args Git 参数
 * @returns 标准输出
 */
function git(...args: string[]): string {
    const child = run(["git", ...args], ROOT);
    if (child.exitCode !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${child.stderr}`);
    }
    return child.stdout;
}

beforeAll(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-npx-durability-"));
    home = join(sandbox, "home");
    npmCache = join(sandbox, "npm-cache");
    const packDir = join(sandbox, "pack");
    const cwd = join(sandbox, "cwd");
    env = lifecycleEnvironment(sandbox, {
        HOME: home,
        CLAUDE_CONFIG_DIR: join(home, ".claude"),
        PARAX_STATE_ROOT: join(home, ".parax"),
        npm_config_cache: npmCache,
        PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE,
    });
    for (const dir of [home, npmCache, packDir, cwd]) {
        mkdirSync(dir, {recursive: true});
    }

    beforeHead = git("rev-parse", "HEAD");
    beforeRefs = git("for-each-ref", "--format=%(refname):%(objectname)", "refs/heads");
    beforeStatus = git("status", "--porcelain=v1");

    const pack = run(["npm", "pack", "--json", "--pack-destination", packDir], ROOT);
    if (pack.exitCode !== 0) {
        npxResult = pack;
        return;
    }
    const filename = (JSON.parse(pack.stdout) as Array<{filename: string}>)[0]!.filename;
    const tarball = join(packDir, filename);
    npxResult = run([
        "npx", "--yes", `--package=${tarball}`, "parax", "setup", "--host", "both", "--quiet",
    ], cwd);
    if (npxResult.exitCode !== 0) {
        return;
    }

    const configCli = join(home, ".parax", "runtime", "bin", "parax-config.ts");
    const configSet = run([process.execPath, configCli, "set", "explain_level", "terse"], cwd);
    if (configSet.exitCode !== 0) {
        npxRepeatResult = configSet;
        return;
    }
    const configPath = join(home, ".parax", "config.json");
    configBeforeRepeat = readFileSync(configPath, "utf8");
    npxRepeatResult = run([
        "npx", "--yes", `--package=${tarball}`, "parax", "setup", "--host", "both", "--quiet",
    ], cwd);
    if (npxRepeatResult.exitCode !== 0) {
        return;
    }
    configAfterRepeat = readFileSync(configPath, "utf8");

    cachedPackages = [
        ...new Bun.Glob(`_npx/*/node_modules/${PACKAGE_NAME}/package.json`).scanSync({cwd: npmCache}),
    ];
    rmSync(npmCache, {recursive: true, force: true});

    runtimeProbe = run([
        process.execPath,
        join(home, ".parax", "runtime", "bin", "parax-config.ts"),
        "get",
        "update_check",
    ], cwd);
    browserProbe = run([
        process.execPath,
        join(home, ".parax", "runtime", "bin", "parax-browser.ts"),
        "status",
    ], cwd);

    afterHead = git("rev-parse", "HEAD");
    afterRefs = git("for-each-ref", "--format=%(refname):%(objectname)", "refs/heads");
    afterStatus = git("status", "--porcelain=v1");
}, PACK_INSTALL_TIMEOUT_MS);

afterAll(() => {
    if (sandbox) {
        rmSync(sandbox, {recursive: true, force: true});
    }
});

describe("npx setup survives one-shot package cleanup", () => {
    test("the setup source really came from npm's disposable _npx cache", () => {
        expect(npxResult.exitCode, `${npxResult.stdout}\n${npxResult.stderr}`).toBe(0);
        expect(cachedPackages.length).toBeGreaterThan(0);
        expect(existsSync(npmCache)).toBe(false);
    });

    test("an identical npx setup rerun succeeds and preserves configuration", () => {
        expect(npxRepeatResult.exitCode, `${npxRepeatResult.stdout}\n${npxRepeatResult.stderr}`).toBe(0);
        expect(configAfterRepeat).toBe(configBeforeRepeat);
        expect(JSON.parse(configAfterRepeat)).toMatchObject({explain_level: "terse"});
    });

    test("ownership markers do not retain the deleted _npx source path", () => {
        for (const marker of [
            join(home, ".parax", "runtime", ".parax-owned.json"),
            join(home, ".codex", "parax", ".parax-owned.json"),
        ]) {
            const parsed = JSON.parse(readFileSync(marker, "utf8")) as Record<string, unknown>;
            expect(parsed.package).toBe(PACKAGE_NAME);
            expect(parsed.installation).toEqual({method: "npm", mode: "npx"});
            expect(parsed).not.toHaveProperty("source");
        }
    });

    test("the copied runtime and browser dependencies execute after the _npx cache is deleted", () => {
        expect(runtimeProbe.exitCode, `${runtimeProbe.stdout}\n${runtimeProbe.stderr}`).toBe(0);
        expect(runtimeProbe.stdout).toBe("true");
        expect(browserProbe.exitCode, `${browserProbe.stdout}\n${browserProbe.stderr}`).toBe(0);
        expect(JSON.parse(browserProbe.stdout)).toMatchObject({ok: true, running: false, slug: expect.any(String)});
    });

    test("Claude and Codex Skills still resolve inside durable roots", () => {
        const claudeSkill = join(home, ".claude", "skills", "parax", "skills", "plan", "SKILL.md");
        const claudeManifest = join(home, ".claude", "skills", "parax", ".claude-plugin", "plugin.json");
        const codexCanonical = join(
            home,
            ".codex",
            "parax",
            "codex-skills",
            "parax-plan",
            "SKILL.md",
        );
        const codexExposed = join(home, ".codex", "skills", "parax-plan", "SKILL.md");
        expect(existsSync(claudeSkill)).toBe(true);
        expect(existsSync(claudeManifest)).toBe(true);
        expect(existsSync(codexCanonical)).toBe(true);
        expect(existsSync(codexExposed)).toBe(true);
        expect(realpathSync(claudeSkill).startsWith(realpathSync(home))).toBe(true);
        expect(realpathSync(codexExposed)).toBe(realpathSync(codexCanonical));
    });

    test("the npx setup chain never mutates checkout HEAD, refs, or status", () => {
        expect(afterHead).toBe(beforeHead);
        expect(afterRefs).toBe(beforeRefs);
        expect(afterStatus).toBe(beforeStatus);
    });
});
