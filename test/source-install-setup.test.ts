/**
 * @fileoverview Git clone 安装必须使用源码入口并把所有宿主状态留在临时 HOME
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {
    chmodSync,
    copyFileSync,
    cpSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {BROWSER_EXECUTABLE} from "./helpers/install-browser-locator.ts";

import {applyConfigChanges} from "../lib/config/store.ts";
import {readUserConfig} from "../lib/config/settings.ts";
import {lifecycleEnvironment, type LifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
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
    const childEnv = {...process.env, ...env};
    delete childEnv.PARAX_SKILLS_ROOT;
    delete childEnv.PARAX_INSTALL_METHOD;
    delete childEnv.PARAX_INSTALL_SOURCE;
    const result = Bun.spawnSync(command, {
        cwd,
        env: childEnv,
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
        USERPROFILE: join(sandbox, "home"),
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
    chmodSync(join(source, "hooks", "claude", "recovery-hook"), 0o755);
    chmodSync(join(source, "hooks", "codex", "safety-hook"), 0o755);
    symlinkSync(join(ROOT, "node_modules"), join(source, "node_modules"), process.platform === "win32" ? "junction" : "dir");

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
        expect(existsSync(join(env.HOME, ".parax", "runtimes", "claude", "bin", "parax.ts"))).toBe(true);
        expect(existsSync(join(
            env.HOME,
            ".parax",
            "runtimes",
            "claude",
            "bin",
            "parax-skill-routing.ts",
        ))).toBe(true);
        expect(existsSync(join(
            env.HOME,
            ".parax",
            "runtimes",
            "claude",
            "bin",
            "parax-artifacts.ts",
        ))).toBe(false);
        expect(existsSync(join(
            env.HOME,
            ".parax",
            "runtimes",
            "claude",
            "bin",
            "parax-routing.ts",
        ))).toBe(false);
        expect(existsSync(join(
            env.HOME,
            ".parax",
            "runtimes",
            "claude",
            "bin",
            "parax-recovery.ts",
        ))).toBe(true);
        expect(existsSync(join(
            env.HOME,
            ".parax",
            "runtimes",
            "claude",
            "hooks",
            "claude",
            "recovery-hook",
        ))).toBe(true);
        expect(existsSync(join(env.HOME, ".parax", "runtimes", "claude", "PARAX.md"))).toBe(true);
        expect(existsSync(join(env.HOME, ".parax", "runtimes", "claude", "locales"))).toBe(false);
        expect(existsSync(join(env.HOME, ".parax", "runtimes", "codex", "locales"))).toBe(false);
        expect(existsSync(join(env.HOME, ".parax", "runtimes", "codex", "bin", "parax.ts"))).toBe(true);
        expect(existsSync(join(
            env.HOME,
            ".parax",
            "runtimes",
            "codex",
            "bin",
            "parax-skill-routing.ts",
        ))).toBe(true);
        expect(existsSync(join(env.HOME, ".parax", "runtimes", "codex", "PARAX.md"))).toBe(true);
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
            "runtimes",
            "claude",
            "claude-plugin",
            "hooks",
            "hooks.json",
        ), "utf8");
        expect(claudeHooks.match(/hooks\/claude\/recovery-hook/g)).toHaveLength(5);
        const codexHooks = readFileSync(join(env.CODEX_HOME, "hooks.json"), "utf8");
        expect(codexHooks.match(/hooks\/codex\/safety-hook/g)).toHaveLength(2);
        expect(codexHooks.match(/hooks\/codex\/recovery-hook/g)).toHaveLength(6);
        expect(codexHooks.match(/hooks\/codex\/question-fallback-hook/g)).toHaveLength(1);
        expect(existsSync(join(env.HOME, ".parax/runtimes/agy/bin/parax.ts"))).toBe(true);
        expect(existsSync(join(env.HOME, ".gemini/config/plugins/parax/skills/parax-plan/SKILL.md"))).toBe(true);
        expect(existsSync(join(source, ".agents"))).toBe(false);
    });

    test("rewrites the Claude runtime entries and review checklist", () => {
        const skills = join(env.HOME, ".parax/runtimes/claude/skills");
        const entries = readdirSync(skills).map(name => join(name, "SKILL.md"))
            .filter(file => existsSync(join(skills, file)));
        expect(entries).toHaveLength(29);
        const files = [...entries, "review/checklist.md"];
        expect(files.filter(file => readFileSync(join(skills, file), "utf8").includes("${PARAX_ROOT}"))).toEqual([]);
    });

    test("resolves the checklist references for all installed hosts", () => {
        for (const dir of [".parax/runtimes/claude", ".parax/runtimes/codex", ".parax/runtimes/agy"]) {
            const root = join(env.HOME, dir);
            const checklist = readFileSync(join(root, "skills/review/checklist.md"), "utf8");
            const prefix = dir === ".parax/runtimes/codex" ? "${PARAX_ROOT:-$HOME/.parax/runtimes/codex}" : root.replaceAll("\\", "/");
            expect(checklist).toContain(`${prefix}/skills/checklists/references/`);
        }
    });

    test("runtime setup directs users to the launcher or source checkout", () => {
        const result = run([process.execPath, join(env.HOME, ".parax/runtimes/claude/bin/parax.ts"), "setup"], sandbox);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("parax setup");
        expect(result.stderr).toContain("bun setup.ts");
    });

    test("keeps development commands and their scripts in the checkout only", () => {
        const checkout = JSON.parse(readFileSync(join(source, "package.json"), "utf8"));
        for (const dir of [".parax/runtimes/claude", ".parax/runtimes/codex", ".parax/runtimes/agy"]) {
            const root = join(env.HOME, dir);
            const installed = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
            for (const key of ["status", "eval:compare", "eval:list", "eval:summary", "test:select"]) {
                const file = checkout.scripts[key].slice("bun ".length);
                expect(existsSync(join(source, file))).toBe(true);
                expect(existsSync(join(root, file)), file).toBe(false);
                expect(installed.scripts).not.toHaveProperty(key);
            }
            expect(installed.scripts).toEqual({build: checkout.scripts.build});
            expect(existsSync(join(root, "scripts/pack-release.ts"))).toBe(true);
        }
    });

    test("setup subprocesses use the temporary home for the Windows user profile", () => {
        const profile = run([process.execPath, "-e", "process.stdout.write(process.env.USERPROFILE ?? '')"], source);
        expect(profile.exitCode, profile.stderr).toBe(0);
        expect(profile.stdout).toBe(env.HOME);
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
            join(env.HOME, ".parax", "runtimes", "claude", ".parax-owned.json"),
            join(env.HOME, ".parax", "runtimes", "codex", ".parax-owned.json"),
            join(env.HOME, ".parax/runtimes/agy/.parax-owned.json"),
            join(env.HOME, ".gemini/config/plugins/parax/.parax-owned.json"),
        ]) {
            const value = JSON.parse(readFileSync(marker, "utf8")) as Record<string, unknown>;
            expect(value.installation).toEqual({method: "git", source});
        }
    });

    test("repair ignores dist even when a generated file and a foreign skill have that name", () => {
        const dist = join(source, "skills/dist");
        const foreign = join(env.CLAUDE_CONFIG_DIR, "skills/parax-dist");
        mkdirSync(dist);
        mkdirSync(foreign);
        writeFileSync(join(dist, "SKILL.md"), "Build output");
        writeFileSync(join(foreign, "SKILL.md"), "User skill");
        const repair = run([process.execPath, join(source, "setup.ts"), "--repair", "--quiet"], source);
        rmSync(dist, {recursive: true});
        expect(repair.exitCode, repair.stderr).toBe(0);
        expect(readFileSync(join(foreign, "SKILL.md"), "utf8")).toBe("User skill");
    }, 30_000);

    test("failed dependency resolution preserves installed assets, packages and ownership", () => {
        const markers = [".parax/runtimes/claude", ".parax/runtimes/codex", ".parax/runtimes/agy"]
            .map(dir => join(env.HOME, dir, ".parax-owned.json"));
        const files = markers.flatMap(path => [path, ...["package.json", "node_modules/playwright/package.json", "PARAX.md"]
            .map(file => join(path, "..", file))]);
        const before = files.map(path => readFileSync(path, "utf8"));
        writeFileSync(join(source, "PARAX.md"), "new source");
        const manifest = join(source, "package.json");
        const pkg = JSON.parse(readFileSync(manifest, "utf8"));
        pkg.version = "999.0.0";
        pkg.dependencies["parax-missing-dependency"] = "1.0.0";
        writeFileSync(manifest, JSON.stringify(pkg));
        const repair = run([process.execPath, join(source, "setup.ts"), "--repair", "--quiet"], source);
        expect(repair.exitCode, repair.stderr).toBe(1);
        expect(repair.stderr.match(/cannot resolve runtime dependency parax-missing-dependency/g)).toHaveLength(3);
        expect(files.map(path => readFileSync(path, "utf8"))).toEqual(before);
    }, 30_000);
});
