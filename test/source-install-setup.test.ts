/**
 * @fileoverview Git clone 安装必须使用源码入口并把所有宿主状态留在临时 HOME
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {
    chmodSync,
    copyFileSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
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
let rerunResult: Result = {exitCode: -1, stdout: "", stderr: "setup rerun did not run"};
let repairResult: Result = {exitCode: -1, stdout: "", stderr: "repair did not run"};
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
    for (const relative of [
        "bin/parax-artifacts.ts",
        "bin/parax-routing.ts",
        "lib/artifact-migration.ts",
        "lib/skill-routing.ts",
    ]) {
        rmSync(join(source, relative), {force: true});
    }
    for (const relative of [
        "PARAX.md",
        "setup",
        "setup.ps1",
        "setup.ts",
        "bin/parax.ts",
        "bin/parax-config.ts",
        "bin/parax-claude-recovery.ts",
        "bin/parax-branch-policy.ts",
        "bin/parax-codex-safety.ts",
        "bin/parax-doctor.ts",
        "bin/parax-routing-write.ts",
        "hooks/hooks.json",
        "hosts/claude/hooks/careful-hook.ts",
        "hosts/claude/hooks/freeze-hook.ts",
        "hosts/claude/hooks/recovery-hook",
        "hosts/claude/hooks/recovery-hook.ts",
        "hosts/codex/hooks/safety-hook",
        "hosts/codex/hooks/safety-hook.ts",
        "hosts/claude.ts",
        "hosts/codex.ts",
        "lib/browser-setup.ts",
        "lib/branch-policy.ts",
        "lib/careful-policy.ts",
        "lib/codegraph-setup.ts",
        "lib/context-mode-setup.ts",
        "lib/file-transaction.ts",
        "lib/claude-recovery.ts",
        "lib/codex-hooks.ts",
        "lib/codex-plugin.ts",
        "lib/codex-setup.ts",
        "lib/freeze-policy.ts",
        "lib/interactive-prompts.ts",
        "lib/project-settings.ts",
        "lib/runtime-ownership.ts",
        "lib/routing-rules.ts",
        "lib/routing-write.ts",
        "lib/setup-command.ts",
        "lib/setup-plan.ts",
        "lib/setup-tui.ts",
        "lib/ui-locale.ts",
        "scripts/gen-skill-docs.ts",
        "scripts/host-config.ts",
        "scripts/host-docs.ts",
        "scripts/resolvers/gen-preamble.ts",
        "scripts/resolvers/index.ts",
        "scripts/resolvers/preamble/gen-ai-is-a-dumbass.ts",
        "scripts/resolvers/preamble/gen-make-ai-speak-like-a-human.ts",
        "scripts/resolvers/preamble/gen-preamble-bash.ts",
        "scripts/resolvers/preamble/gen-routing-injection.ts",
        "scripts/resolvers/preamble/gen-tool-selection.ts",
        "skills/careful/SKILL.md",
        "skills/careful/SKILL.md.tmpl",
        "skills/unfreeze/SKILL.md.tmpl",
        "locales/en.json",
        "locales/zh-CN.json",
    ]) {
        const target = join(source, relative);
        mkdirSync(dirname(target), {recursive: true});
        copyFileSync(join(ROOT, relative), target);
    }
    chmodSync(join(source, "setup"), 0o755);
    chmodSync(join(source, "hosts", "claude", "hooks", "recovery-hook"), 0o755);
    chmodSync(join(source, "hosts", "codex", "hooks", "safety-hook"), 0o755);
    symlinkSync(join(ROOT, "node_modules"), join(source, "node_modules"));

    setupResult = run([join(source, "setup"), "--host", "both", "--default", "--quiet"], source);
    if (setupResult.exitCode === 0) {
        const configPath = join(env.HOME,".parax","config.json");
        mkdirSync(dirname(configPath),{recursive: true});
        writeFileSync(configPath,'{"branch_naming_default":"ask","routing_declined":"true"}\n',"utf8");
        rerunResult = run([join(source, "setup"), "--host", "both", "--default", "--quiet"], source);
        configAfterRerun = readFileSync(configPath,"utf8");
    }
    if (rerunResult.exitCode === 0) {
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
    test("the production source wrapper installs, reruns, and repairs both selected hosts", () => {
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
        expect(codexHooks.match(/hosts\/codex\/hooks\/safety-hook/g)).toHaveLength(3);
        expect(existsSync(join(source, ".agents"))).toBe(false);
    });

    test("normal rerun preserves explicit user configuration",() => {
        expect(configAfterRerun).toBe('{"branch_naming_default":"ask","routing_declined":"true"}\n');
    });

    test("ownership records the verified Git source instead of guessing from the runtime path", () => {
        for (const marker of [
            join(env.HOME, ".parax", "runtime", ".parax-owned.json"),
            join(env.CODEX_HOME, "parax", ".parax-owned.json"),
        ]) {
            const value = JSON.parse(readFileSync(marker, "utf8")) as Record<string, unknown>;
            expect(value.installation).toEqual({method: "git", source});
        }
    });
});
