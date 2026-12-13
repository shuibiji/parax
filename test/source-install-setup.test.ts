/**
 * @fileoverview Git clone 安装必须使用源码入口并把所有宿主状态留在临时 HOME
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {
    chmodSync,
    copyFileSync,
    cpSync,
    existsSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {chromium} from "playwright";

import {applyConfigChanges} from "../bin/parax-config.ts";
import {readUserConfig} from "../lib/project-settings.ts";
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
let rerunResult: Result = {exitCode: -1, stdout: "", stderr: "setup rerun did not run"};
let repairResult: Result = {exitCode: -1, stdout: "", stderr: "repair did not run"};
let configBeforeRerun: ReturnType<typeof readUserConfig>;
let configRowAfterRerun: ReturnType<typeof readUserConfig>;
let configAfterRerun = "";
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
    sandbox = mkdtempSync(join(tmpdir(), "p-src-"));
    source = join(sandbox, "source");
    env = lifecycleEnvironment(sandbox, {
        PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE,
        GEMINI_HOME: join(sandbox, "home/.gemini"),
        CODEX_API_KEY: "test-only-key",
    });
    beforeHead = realGit("rev-parse", "HEAD");
    beforeRefs = realGit("for-each-ref", "--format=%(refname):%(objectname)", "refs/heads");
    beforeStatus = realGit("status", "--porcelain=v1");

    const cloned = run(["git", "clone", "--no-hardlinks", "--quiet", ROOT, source], sandbox);
    if (cloned.exitCode !== 0) {
        setupResult = cloned;
        return;
    }
    for (const relative of ["PARAX.md", "setup.ts"]) {
        copyFileSync(join(ROOT, relative), join(source, relative));
    }
    for (const directory of ["bin", "hooks", "hosts", "lib", "scripts", "skills"]) {
        const target = join(source, directory);
        rmSync(target, {recursive: true, force: true});
        cpSync(join(ROOT, directory), target, {recursive: true});
    }
    chmodSync(join(source, "hosts", "claude", "hooks", "recovery-hook"), 0o755);
    chmodSync(join(source, "hosts", "codex", "hooks", "safety-hook"), 0o755);
    symlinkSync(join(ROOT, "node_modules"), join(source, "node_modules"));

    setupResult = run([process.execPath, join(source, "setup.ts"), "--host", "all", "--quiet"], source);
    if (setupResult.exitCode === 0) {
        const config = [process.execPath, join(source, "bin/parax-config.ts")];
        applyConfigChanges([
            {action: "set", key: "branch_naming_default", value: "ask", label: "Branch creation", previous: "ask"},
            {action: "set", key: "routing_declined", value: "true", label: "Routing", previous: "false"},
        ], env);
        configBeforeRerun = readUserConfig(env);
        rerunResult = run([process.execPath, join(source, "setup.ts"), "--host", "all", "--quiet"], source);
        configRowAfterRerun = readUserConfig(env);
        const list = run([...config, "list"], source);
        expect(list.exitCode, list.stderr).toBe(0);
        configAfterRerun = list.stdout;
    }
    if (rerunResult.exitCode === 0) {
        repairResult = run([process.execPath, join(source, "setup.ts"), "--repair", "--quiet"], source);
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
    test("the production source entry installs, reruns, and repairs all three hosts", () => {
        expect(setupResult.exitCode, `${setupResult.stdout}\n${setupResult.stderr}`).toBe(0);
        expect(rerunResult.exitCode, `${rerunResult.stdout}\n${rerunResult.stderr}`).toBe(0);
        expect(repairResult.exitCode, `${repairResult.stdout}\n${repairResult.stderr}`).toBe(0);
        expect(existsSync(join(env.HOME, ".parax", "runtime", "bin", "parax.ts"))).toBe(true);
        expect(existsSync(join(
            env.HOME,
            ".parax",
            "runtime",
            "bin",
            "parax-routing-write.ts",
        ))).toBe(true);
        expect(existsSync(join(
            env.HOME,
            ".parax",
            "runtime",
            "bin",
            "parax-artifacts.ts",
        ))).toBe(false);
        expect(existsSync(join(
            env.HOME,
            ".parax",
            "runtime",
            "bin",
            "parax-routing.ts",
        ))).toBe(false);
        expect(existsSync(join(
            env.HOME,
            ".parax",
            "runtime",
            "bin",
            "parax-claude-recovery.ts",
        ))).toBe(true);
        expect(existsSync(join(
            env.HOME,
            ".parax",
            "runtime",
            "hosts",
            "claude",
            "hooks",
            "recovery-hook",
        ))).toBe(true);
        expect(existsSync(join(env.HOME, ".parax", "runtime", "PARAX.md"))).toBe(true);
        expect(existsSync(join(env.HOME, ".parax", "runtime", "locales"))).toBe(false);
        expect(existsSync(join(env.HOME, ".codex", "parax", "locales"))).toBe(false);
        expect(existsSync(join(env.HOME, ".codex", "parax", "bin", "parax.ts"))).toBe(true);
        expect(existsSync(join(
            env.HOME,
            ".codex",
            "parax",
            "bin",
            "parax-routing-write.ts",
        ))).toBe(true);
        expect(existsSync(join(env.HOME, ".codex", "parax", "PARAX.md"))).toBe(true);
        expect(existsSync(
            join(env.CLAUDE_CONFIG_DIR, "skills", "parax", "skills", "plan", "SKILL.md"),
        )).toBe(true);
        expect(existsSync(join(
            env.CODEX_HOME,
            "skills",
            "parax-plan",
            "SKILL.md",
        ))).toBe(true);
        expect(existsSync(join(
            env.CODEX_HOME,
            "skills",
            "parax-careful",
            "SKILL.md",
        ))).toBe(true);
        const claudeHooks = readFileSync(join(
            env.HOME,
            ".parax",
            "runtime",
            "claude-plugin",
            "hooks",
            "hooks.json",
        ), "utf8");
        expect(claudeHooks.match(/hosts\/claude\/hooks\/recovery-hook/g)).toHaveLength(5);
        const codexHooks = readFileSync(join(env.CODEX_HOME, "hooks.json"), "utf8");
        expect(codexHooks.match(/hosts\/codex\/hooks\/safety-hook/g)).toHaveLength(2);
        expect(codexHooks.match(/hosts\/codex\/hooks\/recovery-hook/g)).toHaveLength(6);
        expect(codexHooks.match(/hosts\/codex\/hooks\/question-fallback-hook/g)).toHaveLength(1);
        expect(existsSync(join(env.HOME, ".parax/agy-runtime/bin/parax.ts"))).toBe(true);
        expect(existsSync(join(env.HOME, ".gemini/config/plugins/parax/skills/parax-plan/SKILL.md"))).toBe(true);
        expect(existsSync(join(source, ".agents"))).toBe(false);
    });

    test("normal rerun preserves explicit user configuration",() => {
        expect(JSON.parse(configAfterRerun).filter((row: {source: string}) => row.source === "set")).toEqual([
            {key: "routing_declined", value: "true", source: "set"},
            {key: "branch_naming_default", value: "ask", source: "set"},
        ]);
        expect(configRowAfterRerun).toEqual(configBeforeRerun);
    });

    test("ownership records the verified Git source instead of guessing from the runtime path", () => {
        for (const marker of [
            join(env.HOME, ".parax", "runtime", ".parax-owned.json"),
            join(env.CODEX_HOME, "parax", ".parax-owned.json"),
            join(env.HOME, ".parax/agy-runtime/.parax-owned.json"),
            join(env.HOME, ".gemini/config/plugins/parax/.parax-owned.json"),
        ]) {
            const value = JSON.parse(readFileSync(marker, "utf8")) as Record<string, unknown>;
            expect(value.installation).toEqual({method: "git", source});
        }
    });
});
