/**
 * @fileoverview Git clone 安装必须使用源码入口并把所有宿主状态留在临时 HOME
 *
 * Tier: gate. Cost: free. Method: local git clone, production ./setup, and installed artifact inspection.
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {
    chmodSync,
    copyFileSync,
    existsSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {chromium} from "playwright";

import {lifecycleEnvironment, type LifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const BROWSER_EXECUTABLE = process.env.PARAX_BROWSER_EXECUTABLE_PATH
    ?? Bun.which("google-chrome")
    ?? Bun.which("chromium")
    ?? Bun.which("chromium-browser")
    ?? chromium.executablePath();
type Result = {exitCode: number; stdout: string; stderr: string};

let sandbox = "";
let source = "";
let env: LifecycleEnvironment;
let setupResult: Result = {exitCode: -1, stdout: "", stderr: "setup did not run"};
let repairResult: Result = {exitCode: -1, stdout: "", stderr: "repair did not run"};
let beforeHead = "";
let beforeRefs = "";
let beforeStatus = "";

/**
 * 在隔离环境运行命令
 * @param command 命令及参数
 * @param cwd 工作目录
 */
function run(command: string[], cwd: string): Result {
    const result = Bun.spawnSync(command, {
        cwd,
        env: {...process.env, ...env},
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        exitCode: result.exitCode,
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
    };
}

/**
 * 读取真实仓库状态但不使用真实 Git 配置
 * @param args Git 参数
 */
function realGit(...args: string[]): string {
    const result = run(["git", ...args], ROOT);
    if (result.exitCode !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
    }
    return result.stdout;
}

beforeAll(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-source-install-"));
    source = join(sandbox, "source");
    env = lifecycleEnvironment(sandbox, {
        PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE,
    });
    beforeHead = realGit("rev-parse", "HEAD");
    beforeRefs = realGit("for-each-ref", "--format=%(refname):%(objectname)", "refs/heads");
    beforeStatus = realGit("status", "--porcelain=v1");

    const cloned = run(["git", "clone", "--no-hardlinks", "--quiet", ROOT, source], sandbox);
    if (cloned.exitCode !== 0) {
        setupResult = cloned;
        return;
    }
    for (const relative of [
        "setup",
        "setup.ts",
        "bin/parax.ts",
        "bin/parax-doctor.ts",
        "lib/interactive-prompts.ts",
        "lib/runtime-ownership.ts",
    ]) {
        copyFileSync(join(ROOT, relative), join(source, relative));
    }
    chmodSync(join(source, "setup"), 0o755);
    symlinkSync(join(ROOT, "node_modules"), join(source, "node_modules"));

    setupResult = run([join(source, "setup"), "--host", "both", "--quiet"], source);
    if (setupResult.exitCode === 0) {
        repairResult = run([join(source, "setup"), "--repair", "--quiet"], source);
    }
}, 120_000);

afterAll(() => {
    try {
        expect(realGit("rev-parse", "HEAD")).toBe(beforeHead);
        expect(realGit("for-each-ref", "--format=%(refname):%(objectname)", "refs/heads"))
            .toBe(beforeRefs);
        expect(realGit("status", "--porcelain=v1")).toBe(beforeStatus);
    } finally {
        rmSync(sandbox, {recursive: true, force: true});
    }
});

describe("Git source installation", () => {
    test("the production source wrapper installs and repairs both selected hosts", () => {
        expect(setupResult.exitCode, `${setupResult.stdout}\n${setupResult.stderr}`).toBe(0);
        expect(repairResult.exitCode, `${repairResult.stdout}\n${repairResult.stderr}`).toBe(0);
        expect(existsSync(join(env.HOME, ".parax", "runtime", "bin", "parax.ts"))).toBe(true);
        expect(existsSync(join(env.HOME, ".codex", "skills", "parax", "bin", "parax.ts"))).toBe(true);
        expect(existsSync(join(env.CLAUDE_CONFIG_DIR, "skills", "parax-plan", "SKILL.md"))).toBe(true);
        expect(existsSync(join(env.CODEX_HOME, "skills", "parax-plan", "SKILL.md"))).toBe(true);
    });

    test("ownership records the verified Git source instead of guessing from the runtime path", () => {
        for (const marker of [
            join(env.HOME, ".parax", "runtime", ".parax-owned.json"),
            join(env.CODEX_HOME, "skills", "parax", ".parax-owned.json"),
        ]) {
            const value = JSON.parse(readFileSync(marker, "utf8")) as Record<string, unknown>;
            expect(value.installation).toEqual({method: "git", source});
        }
    });
});
