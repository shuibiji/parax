/**
 * @fileoverview 验证宿主安装参数和 Config 保留行为
 */

import {afterEach, describe, expect, test} from "bun:test";
import {spawn} from "node:child_process";
import {applyConfigChanges} from "../lib/config/store.ts";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter, join, relative} from "node:path";
import {BROWSER_EXECUTABLE} from "./helpers/install-browser-locator.ts";

import {
    CLAUDE_RECOVERY_WORKER_MARKER,
    readClaudeRecoverySession,
    writeClaudeRecoverySession,
} from "../lib/recovery/claude-recovery.ts";
import {readAgentCatalog} from "../lib/agents/catalog";
import {withParaxDbReadOnly} from "../lib/db";
import {readUserConfig} from "../lib/config/settings.ts";
import {lifecycleEnvironment, lifecyclePath} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const SETUP = join(ROOT, "setup.ts");
const roots: string[] = [];

type Result = {exitCode: number; stdout: string; stderr: string};

/**
 * 创建带伪造 Claude CLI 的隔离安装目录
 * @returns 隔离目录、HOME 和 PATH
 */
function fixture(): {sandbox: string; home: string; path: string} {
    const sandbox = mkdtempSync(join(tmpdir(), "parax-setup-profile-"));
    roots.push(sandbox);
    const home = join(sandbox, "home");
    const bin = join(sandbox, "bin");
    mkdirSync(home, {recursive: true});
    mkdirSync(bin, {recursive: true});
    const claude = join(bin, "claude");
    writeFileSync(claude, "#!/bin/sh\nexit 0\n");
    chmodSync(claude, 0o755);
    return {sandbox, home, path: `${bin}${delimiter}${lifecyclePath(sandbox)}`};
}

/**
 * 在隔离环境运行 Setup
 * @param args Setup 参数
 * @param executablePath Browser 可执行文件
 * @param extraEnv 额外测试环境
 * @param fx 隔离安装目录，不传时新建
 * @returns 命令结果和 HOME
 */
function runSetup(
    args: string[],
    executablePath = BROWSER_EXECUTABLE,
    extraEnv: NodeJS.ProcessEnv = {},
    fx = fixture(),
): Result & {home: string} {
    const child = Bun.spawnSync([process.execPath, SETUP, ...args], {
        cwd: ROOT,
        env: {
            ...lifecycleEnvironment(fx.sandbox, {
                HOME: fx.home,
                CLAUDE_CONFIG_DIR: join(fx.home, ".claude"),
                PARAX_STATE_ROOT: join(fx.home, ".parax"),
                PARAX_BROWSER_EXECUTABLE_PATH: executablePath,
                PATH: fx.path,
            }),
            ...extraEnv,
        },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        home: fx.home,
        exitCode: child.exitCode,
        stdout: child.stdout.toString(),
        stderr: child.stderr.toString(),
    };
}

/**
 * 新建 Codex 配置目录
 * @param config config.toml 内容，不传时不写配置文件
 * @returns Codex 配置目录
 */
function codexHome(config?: string): string {
    const dir = mkdtempSync(join(tmpdir(), "parax-codex-model-"));
    roots.push(dir);
    if (config !== undefined) {
        writeFileSync(join(dir, "config.toml"), config);
    }
    return dir;
}

/**
 * 读出安装生成的 Codex 技能用的模型类别
 * @param home 安装用的 HOME
 * @returns 模型补充规则标题里的类别，没有时为 null
 */
function generatedCodexModel(home: string): string | null {
    const skill = readFileSync(join(home, ".parax", "runtimes", "codex", "codex-skills", "parax-review", "SKILL.md"), "utf8");
    return skill.match(/^## Model-Specific Behavioral Patch \(([a-z0-9.-]+)\)$/m)?.[1] ?? null;
}

/**
 * 用模拟 codex 命令和指定的 Codex 配置目录运行安装
 * @param args Setup 参数
 * @param home Codex 配置目录
 * @param fx 隔离安装目录，不传时新建
 * @returns 命令结果和 HOME
 */
function runCodexSetup(args: string[], home: string, fx = fixture()): Result & {home: string} {
    const codex = join(fx.sandbox, "bin", "codex");
    writeFileSync(codex, "#!/bin/sh\nexit 0\n");
    chmodSync(codex, 0o755);
    return runSetup(args, BROWSER_EXECUTABLE, {CODEX_HOME: home}, fx);
}

// 只安装 Codex 集成
const CODEX_ONLY = ["--host", "codex", "--quiet"];

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("non-interactive Setup", () => {
    test("refuses a flat Claude link to a sibling of the owned skill root", () => {
        const fx = fixture();
        expect(runSetup(["--host", "claude"], BROWSER_EXECUTABLE, {}, fx).exitCode).toBe(0);
        const sibling = join(fx.home, ".parax/runtimes/claude/claude-skills-other");
        const link = join(fx.home, ".claude/skills/parax-plan");
        mkdirSync(sibling);
        symlinkSync(sibling, link, "junction");
        const result = runSetup(["--host", "claude"], BROWSER_EXECUTABLE, {}, fx);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain(`foreign legacy Claude skill blocks migration at ${link}`);
        expect(existsSync(link)).toBe(true);
    });

    test("migrates the legacy ParaX skill at the Claude plugin path and preserves foreign entries", () => {
        const fx = fixture();
        const plugin = join(fx.home, ".claude/skills/parax");
        mkdirSync(plugin, {recursive: true});
        const skill = join(plugin, "SKILL.md");
        writeFileSync(skill, "foreign");
        const blocked = runSetup(["--host", "claude"], BROWSER_EXECUTABLE, {}, fx);
        expect(blocked.exitCode).toBe(1);
        expect(blocked.stderr).toContain("refusing to replace foreign Claude plugin");
        expect(readFileSync(skill, "utf8")).toBe("foreign");
        rmSync(skill);
        symlinkSync(join(ROOT, "skills/plan/SKILL.md"), skill);
        const installed = runSetup(["--host", "claude"], BROWSER_EXECUTABLE, {}, fx);
        expect(installed.exitCode, installed.stderr).toBe(0);
        expect(existsSync(join(plugin, ".claude-plugin/plugin.json"))).toBe(true);
        expect(existsSync(skill)).toBe(false);
    });

    test("refuses a mixed legacy Claude plugin before writing the runtime", () => {
        const fx = fixture();
        const plugin = join(fx.home, ".claude/skills/parax");
        mkdirSync(plugin, {recursive: true});
        const entry = join(plugin, "SKILL.md");
        symlinkSync(join(ROOT, "skills/plan/SKILL.md"), entry, "file");
        writeFileSync(join(plugin, "local.txt"), "personal");
        const result = runSetup(["--host", "claude"], BROWSER_EXECUTABLE, {}, fx);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("refusing to replace foreign Claude plugin");
        expect(existsSync(join(fx.home, ".parax/runtimes/claude"))).toBe(false);
        expect(existsSync(entry)).toBe(true);
        expect(readFileSync(join(plugin, "local.txt"), "utf8")).toBe("personal");
    });

    test("preserves personal files during flat Claude skill migration and repair", () => {
        const fx = fixture();
        const flat = join(fx.home, ".claude/skills/parax-plan");
        mkdirSync(flat, {recursive: true});
        const entry = join(flat, "SKILL.md");
        symlinkSync(join(ROOT, "skills/plan/SKILL.md"), entry, "file");
        writeFileSync(join(flat, "local.txt"), "personal");
        for (const args of [["--host", "claude"], ["--repair"]]) {
            const result = runSetup(args, BROWSER_EXECUTABLE, {}, fx);
            expect(result.exitCode, result.stderr).toBe(0);
            expect(existsSync(entry)).toBe(false);
            expect(readFileSync(join(flat, "local.txt"), "utf8")).toBe("personal");
        }
    });

    test("removes the hooks key after clearing the last legacy Claude command", () => {
        const fx = fixture();
        const dir = join(fx.home, ".claude");
        mkdirSync(dir);
        const file = join(dir, "settings.json");
        const command = `"${join(fx.home, ".parax/runtimes/claude")}"/hosts/claude/hooks/freeze-hook`;
        writeFileSync(file, JSON.stringify({theme: "dark", hooks: {PreToolUse: [{hooks: [{command}]}]}}));
        const result = runSetup(["--host", "claude"], BROWSER_EXECUTABLE, {}, fx);
        expect(result.exitCode, result.stderr).toBe(0);
        expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({theme: "dark"});
    });

    test("Doctor uses the expected AGY hook count for both matching and missing hooks", () => {
        const fx = fixture();
        const env = lifecycleEnvironment(fx.sandbox, {
            HOME: fx.home,
            GEMINI_HOME: join(fx.home, ".gemini"),
            PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE,
            PATH: fx.path,
        });
        const installed = runSetup(["--host", "agy"], BROWSER_EXECUTABLE, env, fx);
        expect(installed.exitCode, installed.stderr).toBe(0);
        const file = join(env.GEMINI_HOME!, "config/plugins/parax/hooks.json");
        const hooks = JSON.parse(readFileSync(file, "utf8"));
        const expected = {"parax-careful": hooks["parax-careful"]};
        const preload = join(fx.sandbox, "single-hook.ts");
        writeFileSync(preload, `import {mock} from "bun:test";
            mock.module(${JSON.stringify(join(ROOT, "scripts/gen-skill-docs.ts"))}, () => ({agyHooks: () => (${JSON.stringify(expected)})}));`);
        for (const [actual, code, message] of [
            [expected, 0, "[ok] AGY plugin hooks 1/1"],
            [{}, 1, "[fail] AGY plugin hooks 0/1 matched"],
            [hooks, 1, "[fail] AGY plugin hooks 1/1 matched"],
        ] as const) {
            writeFileSync(file, JSON.stringify(actual));
            const result = Bun.spawnSync([process.execPath, "--preload", preload, join(ROOT, "bin/parax-doctor.ts")], {env});
            expect(result.stdout.toString()).toContain(message);
            expect(result.exitCode, result.stderr.toString()).toBe(code);
        }
    }, 30_000);

    test("invalid Claude settings leave the runtime and plugin untouched and allow retry", () => {
        const fx = fixture();
        const dir = join(fx.home, ".claude");
        mkdirSync(dir);
        const settings = join(dir, "settings.json");
        writeFileSync(settings, "{");
        const args = ["--host", "claude"];
        const failed = runSetup(args, BROWSER_EXECUTABLE, {}, fx);
        expect(failed.exitCode).toBe(1);
        expect(failed.stderr).toContain("JSON");
        const runtime = join(fx.home, ".parax/runtimes/claude");
        expect(existsSync(runtime)).toBe(false);
        expect(existsSync(join(dir, "skills/parax"))).toBe(false);
        writeFileSync(settings, "{}");
        const retry = runSetup(args, BROWSER_EXECUTABLE, {}, fx);
        expect(retry.exitCode, retry.stderr).toBe(0);
        expect(JSON.parse(readFileSync(join(runtime, ".parax-owned.json"), "utf8")).host).toBe("claude");
    });

    test("a failed Claude plugin link leaves a repairable owned runtime", () => {
        const fx = fixture();
        const dir = join(fx.home, ".claude");
        mkdirSync(dir);
        const skills = join(dir, "skills");
        writeFileSync(skills, "occupied");
        expect(runSetup(["--host", "claude"], BROWSER_EXECUTABLE, {}, fx).exitCode).toBe(1);
        expect(readFileSync(skills, "utf8")).toBe("occupied");
        rmSync(skills);
        const repair = runSetup(["--repair"], BROWSER_EXECUTABLE, {}, fx);
        expect(repair.exitCode, repair.stderr).toBe(0);
        expect(existsSync(join(skills, "parax/.claude-plugin/plugin.json"))).toBe(true);
    });

    test("Setup and Repair keep unrelated Claude hooks and private settings", () => {
        const fx = fixture();
        const dir = join(fx.home, ".claude");
        const file = join(dir, "settings.json");
        const runtime = join(fx.home, ".parax", "runtimes", "claude");
        const keep = [
            null,
            {type: "prompt", prompt: "Review"},
            {command: `"${runtime}-other"/hosts/claude/hooks/check`},
            {command: "/company/hook"},
        ];
        const owned = {command: `"${runtime}"/hosts/claude/hooks/freeze-hook`};
        mkdirSync(dir);
        for (const args of [["--host", "claude"], ["--repair"]]) {
            writeFileSync(file, JSON.stringify({hooks: {
                PreToolUse: [{matcher: "Edit", hooks: [...keep, owned]}], Stop: [{hooks: [owned]}],
            }}), {mode: 0o600});
            const result = runSetup(args, BROWSER_EXECUTABLE, {CLAUDE_CONFIG_DIR: ""}, fx);
            expect(result.exitCode, result.stderr).toBe(0);
            expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({hooks: {PreToolUse: [{matcher: "Edit", hooks: keep}]}});
            if (process.platform !== "win32") {
                expect(statSync(file).mode & 0o777).toBe(0o600);
            }
        }
    });

    test("refuses a relative Claude configuration root before writing", () => {
        const dir = codexHome();
        const result = runSetup(["--host", "claude"], BROWSER_EXECUTABLE, {CLAUDE_CONFIG_DIR: relative(ROOT, dir)});
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("absolute path");
        expect(result.stdout).not.toContain("Playwright Chromium");
        expect(existsSync(join(dir, "skills"))).toBe(false);
    });

    test.each([["agy", "GEMINI_HOME"], ["codex", "PARAX_SKILLS_ROOT"]] as const)(
        "rejects a relative %s write root before taking the setup lock or preparing Chromium", (host, key) => {
            const fx = fixture();
            const home = join(fx.sandbox, "user");
            const result = runSetup(["--host", host], BROWSER_EXECUTABLE, {HOME: home, [key]: "relative"}, fx);
            expect(existsSync(join(home, ".parax"))).toBe(false);
            expect(result.exitCode).toBe(1);
            expect(result.stderr).toContain("absolute path: relative");
            expect(result.stdout).not.toContain("Playwright Chromium");
        },
    );

    test("rejects an explicit host in repair mode before installing", () => {
        const result = runSetup(["--host", "claude", "--repair"]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("--repair cannot be combined with --host");
        expect(existsSync(join(result.home, ".claude", "skills"))).toBe(false);
    });

    test("reports a missing explicit Chromium executable without installing or writing host files", () => {
        const fx = fixture();
        const preload = join(fx.sandbox, "watch-installer.ts");
        const marker = join(fx.sandbox, "installer-called");
        writeFileSync(preload, `if (process.argv[1]?.endsWith("cli.js") && process.argv[2] === "install") {
            require("node:fs").writeFileSync(${JSON.stringify(marker)}, "called");
            process.exit(23);
        }`);
        const result = runSetup(["--host", "claude", "--quiet"], "/missing/parax-chromium", {BUN_OPTIONS: `--preload=${preload}`}, fx);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("Playwright Chromium could not be launched:");
        expect(result.stderr).toContain("/missing/parax-chromium");
        expect(existsSync(marker)).toBe(false);
        expect(existsSync(join(fx.home, ".claude", "skills"))).toBe(false);
        expect(existsSync(join(fx.home, ".parax", "runtimes", "claude"))).toBe(false);
    });

    test("reports the bundled Chromium installer's stderr and exits before host installation", () => {
        const fx = fixture();
        const preload = join(fx.sandbox, "installer-error.ts");
        writeFileSync(preload, `if (process.argv[1]?.endsWith("cli.js") && process.argv[2] === "install") {
            console.error("fixture Chromium download failed"); process.exit(23);
        }`);
        const result = runSetup(["--host", "claude", "--quiet"], "", {
            BUN_OPTIONS: `--preload=${preload}`, PATH: join(fx.sandbox, "bin"),
        }, fx);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("Playwright Chromium install failed: fixture Chromium download failed");
        expect(existsSync(join(fx.home, ".claude", "skills"))).toBe(false);
        expect(existsSync(join(fx.home, ".parax", "runtimes", "claude"))).toBe(false);
    });

    test("waits for the setup transaction before changing host files", async () => {
        const fx = fixture();
        const stateRoot = join(fx.home, ".parax");
        const lockPath = join(stateRoot, "setup.lock");
        mkdirSync(lockPath, {recursive: true});
        writeFileSync(join(lockPath, "owner.json"), `${JSON.stringify({
            pid: process.pid,
            token: "setup-cli-profile-test",
        })}\n`);
        const child = Bun.spawn([
            process.execPath,
            SETUP,
            "--host",
            "claude",
            "--quiet",
        ], {
            cwd: ROOT,
            env: lifecycleEnvironment(fx.sandbox, {
                HOME: fx.home,
                CLAUDE_CONFIG_DIR: join(fx.home, ".claude"),
                PARAX_STATE_ROOT: stateRoot,
                PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE,
                PATH: fx.path,
            }),
            stdin: "ignore",
            stdout: "pipe",
            stderr: "pipe",
        });
        const runtimeFile = join(fx.home, ".parax", "runtimes", "claude", "bin", "parax.ts");
        let exited = false;
        void child.exited.then(() => { exited = true; });
        let exitedWhileLocked: boolean;
        let changedWhileLocked: boolean;
        try {
            for (let attempt = 0; attempt < 300 && !exited && !existsSync(runtimeFile); attempt++) {
                await Bun.sleep(10);
            }
            exitedWhileLocked = exited;
            changedWhileLocked = existsSync(runtimeFile);
        } finally {
            rmSync(lockPath, {recursive: true, force: true});
        }
        const [exitCode, stdout, stderr] = await Promise.all([
            child.exited,
            new Response(child.stdout).text(),
            new Response(child.stderr).text(),
        ]);
        expect(exitedWhileLocked, "setup completed while another process held its transaction lock").toBe(false);
        expect(changedWhileLocked, "setup changed host files before lock release").toBe(false);
        expect(exitCode, `${stdout}\n${stderr}`).toBe(0);
        expect(existsSync(runtimeFile)).toBe(true);
    });

    test("help, invalid arguments and partial setup leave the database absent", () => {
        const fx = fixture();
        for (const [argv, code] of [[["--help"], 0], [["--unknown"], 2]] as const) {
            expect(runSetup([...argv], BROWSER_EXECUTABLE, {}, fx).exitCode).toBe(code);
        }
        const invalid = runSetup(["--host", "claude"], BROWSER_EXECUTABLE, {PARAX_STATE_ROOT: "relative"}, fx);
        expect(invalid.exitCode).toBe(1);
        expect(invalid.stderr).toContain("state root must be absolute");
        expect(invalid.stdout).not.toContain("Playwright Chromium");
        mkdirSync(join(fx.home, ".parax/runtimes/codex"), {recursive: true});
        const partial = runSetup(["--host", "both"], BROWSER_EXECUTABLE, {}, fx);
        expect(partial.exitCode).toBe(1);
        expect(partial.stdout).toContain("Claude Code: ready");
        expect(partial.stderr).toContain("refusing to replace foreign codex runtime");
        expect(existsSync(join(fx.home, ".parax/parax.db"))).toBe(false);
    });

    test("ordinary setup initializes each catalog once after unlocking even with a broken cache", () => {
        const fx = fixture();
        const state = join(fx.home, ".parax");
        const cache = join(fx.home, ".codex");
        mkdirSync(cache);
        writeFileSync(join(cache, "models_cache.json"), "{");
        writeFileSync(join(fx.sandbox, "bin", "agy"), `#!/bin/sh
[ -f "$PARAX_STATE_ROOT/parax.db" ] && [ ! -d "$HOME/.parax/setup.lock" ] || exit 2
echo "$*" >> "$HOME/calls"
echo orchestrator
`, {mode: 0o755});
        for (const args of [["--host", "claude", "--quiet"], ["--host", "claude"]]) {
            const result = runSetup(args, BROWSER_EXECUTABLE, {}, fx);
            expect(result.exitCode, result.stderr).toBe(0);
            if (args.includes("--quiet")) {
                expect(result.stderr).toContain("Model catalog unavailable: codex:");
                expect(result.stdout).toContain("Claude Code: ready");
            }
            const catalogs = withParaxDbReadOnly(state, readAgentCatalog);
            expect(catalogs?.map(row => [row.agent, row.initialized, row.models.map(model => model.code)]))
                .toEqual([["codex", true, []], ["claude", true, []], ["agy", true, ["orchestrator"]]]);
            expect(readFileSync(join(fx.home, "calls"), "utf8")).toBe("models\n");
        }
    }, 30_000);

    test.each(["claude", "codex", "both"])("installs explicit %s without host CLIs and keeps repair offline", (host) => {
        const fx = fixture();
        const PATH = lifecyclePath(fx.sandbox).split(delimiter)
            .filter(dir => dir && !Bun.which("claude", {PATH: dir}) && !Bun.which("codex", {PATH: dir})).join(delimiter);
        const result = runSetup(["--host", host, "--quiet"], BROWSER_EXECUTABLE, {PATH}, fx);
        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.stdout).toContain("Playwright Chromium: ready");
        const targets = host === "both" ? ["claude", "codex"] : [host];
        for (const target of targets) {
            const claude = target === "claude";
            const label = claude ? "Claude Code" : "OpenAI Codex CLI";
            expect(result.stdout).toContain(`${label}: integration installed; host CLI not detected`);
            expect(result.stdout).toContain(`install ${target} manually`);
            const skill = claude ? ".claude/skills/parax/skills/plan" : ".codex/skills/parax-plan";
            expect(existsSync(join(fx.home, skill, "SKILL.md"))).toBe(true);
        }
        expect(withParaxDbReadOnly(join(fx.home, ".parax"), db => db.query("SELECT catalog_initialized FROM parax_agents").values()))
            .toEqual([[1], [1], [1]]);
        const state = join(fx.sandbox, "repair");
        const repair = runSetup(["--repair", "--quiet"], "/missing/parax-chromium", {PATH, PARAX_STATE_ROOT: state}, fx);
        expect(existsSync(join(state, "parax.db"))).toBe(false);
        expect(repair.exitCode, repair.stderr).toBe(0);
        expect(repair.stdout).toContain("Playwright Chromium: skipped");
    });

    test("refuses to downgrade a newer owned runtime before changing files",() => {
        const fx = fixture();
        const runtime = join(fx.home,".parax","runtimes","claude");
        mkdirSync(runtime,{recursive: true});
        writeFileSync(join(runtime,"package.json"),JSON.stringify({
            name: "parax-skills",
            version: "999.0.0",
        }));
        writeFileSync(join(runtime,".parax-owned.json"),JSON.stringify({
            package: "parax-skills",
            version: "999.0.0",
            host: "claude",
            installation: {method: "release", baseUrl: "https://example.test/releases"},
        }));
        const before = readFileSync(join(runtime,"package.json"),"utf8");
        const child = Bun.spawnSync([
            process.execPath,
            SETUP,
            "--host",
            "claude",
            "--quiet",
        ],{
            cwd: ROOT,
            env: lifecycleEnvironment(fx.sandbox,{
                HOME: fx.home,
                CLAUDE_CONFIG_DIR: join(fx.home,".claude"),
                PARAX_STATE_ROOT: join(fx.home,".parax"),
                PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE,
                PATH: fx.path,
            }),
            stdin: "ignore",
            stdout: "pipe",
            stderr: "pipe",
        });
        expect(child.exitCode).toBe(1);
        expect(child.stderr.toString()).toContain("refusing to downgrade claude runtime from 999.0.0");
        expect(readFileSync(join(runtime,"package.json"),"utf8")).toBe(before);
        expect(existsSync(join(fx.home,".claude","skills","parax"))).toBe(false);
        const approved = runSetup(["--repair", "--allow-downgrade", "--quiet"], BROWSER_EXECUTABLE, {}, fx);
        expect(approved.exitCode, approved.stderr).toBe(0);
        expect(JSON.parse(readFileSync(join(runtime, "package.json"), "utf8")).version).toBe(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version);
    });

    test("stops an owned recovery worker before replacing the Claude runtime", async () => {
        const fx = fixture();
        const stateRoot = join(fx.home, ".parax");
        const sessionId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
        const token = "setup-owned-worker-token-123456";
        const childEnv = lifecycleEnvironment(fx.sandbox, {
            HOME: fx.home,
            CLAUDE_CONFIG_DIR: join(fx.home, ".claude"),
            PARAX_STATE_ROOT: stateRoot,
            PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE,
            PATH: fx.path,
        });
        const installed = runSetup(["--host", "claude", "--quiet"], BROWSER_EXECUTABLE, {}, fx);
        expect(installed.exitCode, installed.stderr).toBe(0);
        const asset = join(stateRoot, "runtimes/claude/bin/parax.ts");
        writeFileSync(asset, "old runtime");
        const observed = join(fx.sandbox, "asset-at-stop");
        const worker = spawn(
            process.execPath,
            [
                "-e",
                `import {readFileSync, writeFileSync} from "node:fs";
                process.on("SIGTERM", () => {
                    writeFileSync(${JSON.stringify(observed)}, readFileSync(${JSON.stringify(asset)}));
                    process.exit(0);
                });
                console.log("ready");
                setInterval(() => {}, 1000);`,
                CLAUDE_RECOVERY_WORKER_MARKER,
                sessionId,
                token,
            ],
            {cwd: ROOT, env: childEnv, detached: true, stdio: ["ignore", "pipe", "ignore"]},
        );
        worker.unref();
        const stopped = new Promise<boolean>((resolveStopped) => {
            worker.once("exit", () => resolveStopped(true));
        });
        try {
            await new Promise(resolve => worker.stdout.once("data", resolve));
            const startedAt = new Date().toISOString();
            writeClaudeRecoverySession({
                version: 1,
                sessionId,
                skill: "review",
                cwd: ROOT,
                transcriptPath: join(fx.sandbox, "transcript.jsonl"),
                permissionMode: "default",
                status: "waiting",
                failures: 1,
                lastError: "server_error",
                updatedAt: startedAt,
                worker: {
                    pid: worker.pid!,
                    token,
                    startedAt,
                },
            }, childEnv);
            const setup = Bun.spawnSync([
                process.execPath,
                SETUP,
                "--host",
                "claude",
                "--quiet",
            ], {
                cwd: ROOT,
                env: childEnv,
                stdin: "ignore",
                stdout: "pipe",
                stderr: "pipe",
            });
            const exited = await Promise.race([
                stopped,
                Bun.sleep(3_000).then(() => false),
            ]);
            expect(setup.exitCode, `${setup.stdout}\n${setup.stderr}`).toBe(0);
            expect(exited).toBe(true);
            if (process.platform !== "win32") {
                expect(readFileSync(observed, "utf8")).toBe("old runtime");
            }
            expect(readFileSync(asset, "utf8")).toBe(readFileSync(join(ROOT, "bin/parax.ts"), "utf8"));
            expect(readClaudeRecoverySession(sessionId, childEnv)).toBeNull();
        } finally {
            if (worker.exitCode === null && worker.pid) {
                try {
                    if (process.platform === "win32") {
                        worker.kill("SIGKILL");
                    } else {
                        process.kill(-worker.pid, "SIGKILL");
                    }
                } catch {
                    worker.kill("SIGKILL");
                }
            }
        }
    });

    test("preserves explicit Config values during installation", () => {
        const fx = fixture();
        const configDir = join(fx.home, ".parax");
        const config = join(ROOT, "bin/parax-config.ts");
        const env = {HOME: fx.home, PARAX_STATE_ROOT: configDir};
        const initial = [
            {key: "branch_naming_default", value: "smart", source: "set"},
            {key: "api_recovery_enabled", value: "false", source: "set"},
            {key: "external_reviews", value: "disabled", source: "set"},
        ];
        applyConfigChanges(initial.map(({key, value}) => ({action: "set", key, value, label: key, previous: ""})), env);
        const before = readUserConfig(env);
        const child = Bun.spawnSync([
            process.execPath,
            SETUP,
            "--host",
            "claude",
            "--quiet",
        ], {
            cwd: ROOT,
            env: lifecycleEnvironment(fx.sandbox, {
                HOME: fx.home,
                CLAUDE_CONFIG_DIR: join(fx.home, ".claude"),
                PARAX_STATE_ROOT: configDir,
                PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE,
                PATH: fx.path,
            }),
            stdin: "ignore",
            stdout: "pipe",
            stderr: "pipe",
        });
        expect(child.exitCode, `${child.stdout}\n${child.stderr}`).toBe(0);
        expect(readUserConfig(env)).toEqual(before);
        const list = Bun.spawnSync([process.execPath, config, "list"], {env});
        expect(list.exitCode, list.stderr.toString()).toBe(0);
        expect(JSON.parse(list.stdout.toString()).filter((row: {source: string}) => row.source === "set")).toEqual(initial);
        expect(child.stdout.toString()).toContain("Settings: parax config");
    });
});

describe("Codex model selection", () => {
    test("uses gpt when the Codex config is missing or sets model only in a profile", () => {
        for (const config of [undefined, '[profiles.sol]\nmodel = "gpt-5.6-sol"\n']) {
            const result = runCodexSetup(CODEX_ONLY, codexHome(config));
            expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
            expect(generatedCodexModel(result.home)).toBe("gpt");
            expect(result.stdout).toContain("Codex skill model: gpt (default)");
            expect(result.stderr).not.toContain("parax setup:");
        }
    }, 30_000);

    test("uses the top-level config model and leaves the config unchanged", () => {
        const config = '# active model\nmodel = "gpt-5.4"\n[profiles.sol]\nmodel = "gpt-5.6-sol"\n';
        const home = codexHome(config);
        const result = runCodexSetup(CODEX_ONLY, home);
        expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
        expect(generatedCodexModel(result.home)).toBe("gpt-5.4");
        expect(result.stdout).toContain(
            `Codex skill model: gpt-5.4 (from ${join(home, "config.toml")}); after changing the Codex model, run parax setup --repair`,
        );
        expect(result.stdout).not.toContain("--model applies to this setup only");
        expect(readFileSync(join(home, "config.toml"), "utf8")).toBe(config);
    }, 30_000);

    test("rejects a relative HOME before reading a project-local Codex config", () => {
        const fx = fixture();
        mkdirSync(join(fx.home, ".codex"));
        writeFileSync(join(fx.home, ".codex/config.toml"), 'model = "relative-model-probe"');
        const result = Bun.spawnSync([process.execPath, SETUP, ...CODEX_ONLY], {
            cwd: fx.sandbox, env: {HOME: "home", PATH: fx.path, TMPDIR: fx.sandbox},
        });
        expect(result.exitCode).toBe(1);
        expect(result.stderr.toString()).toContain("host configuration root must be an absolute path");
        expect(result.stderr.toString()).not.toContain("relative-model-probe");
    });

    test("a relative CODEX_HOME warns about model fallback but blocks installation", () => {
        const dir = codexHome();
        const result = runCodexSetup(CODEX_ONLY, relative(ROOT, dir));
        expect(result.stderr).toContain("is not an absolute path");
        expect(result.stderr).toContain("Codex skills use the gpt model rules");
        expect(result.exitCode).toBe(1);
        expect(result.stdout).not.toContain("Playwright Chromium");
        expect(existsSync(join(dir, "hooks.json"))).toBe(false);
        expect(existsSync(join(dir, "skills"))).toBe(false);
    });

    test("warns and uses gpt for each Codex config problem", () => {
        const unreadable = codexHome();
        mkdirSync(join(unreadable, "config.toml"));
        for (const [home, warning] of [
            ["", "is not an absolute path"],
            [unreadable, "cannot read"],
            [codexHome("model = ["), "is not valid TOML"],
            [codexHome('model = ["gpt-5.6-sol"]'), "is not text"],
            [codexHome('model = "llama-local"'), "model 'llama-local' in"],
            [codexHome('model = "x\\nERROR: fake"'), "model 'x ERROR: fake' in"],
        ] as const) {
            const result = runCodexSetup(CODEX_ONLY, home);
            expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
            expect(result.stderr).toContain(warning);
            if (warning === "cannot read") {
                expect(result.stderr).toContain(`cannot read ${join(home, "config.toml")}: EISDIR`);
            } else if (warning === "is not valid TOML") {
                const invalid = readFileSync(join(home, "config.toml"), "utf8");
                expect(invalid).toBe("model = [");
                try {
                    Bun.TOML.parse(invalid);
                    throw new Error("Expected invalid TOML");
                } catch (error) {
                    const reason = (error as Error).message.replace(/[\x00-\x1f\x7f]/g, " ");
                    expect(result.stderr).toContain(`${join(home, "config.toml")} is not valid TOML: ${reason}; Codex skills use the gpt model rules.`);
                }
            }
            expect(result.stderr).toContain("Codex skills use the gpt model rules");
            expect(result.stderr).not.toContain("\nERROR: fake");
            expect(generatedCodexModel(result.home)).toBe("gpt");
            expect(result.stdout).toContain("Codex skill model: gpt (default)");
        }
    }, 60_000);

    test("quiet setup forwards successful build stderr once and installs the generated skills", () => {
        const fx = fixture();
        const bun = join(fx.sandbox, "bin", "bun");
        writeFileSync(bun, "#!/bin/sh\nexit 91\n");
        chmodSync(bun, 0o755);
        const preload = join(fx.sandbox, "build-diagnostic.ts");
        writeFileSync(preload, `if (process.argv[1] === ${JSON.stringify(join(ROOT, "scripts", "gen-skill-docs.ts"))}) { console.error("test build diagnostic"); }`);
        const home = codexHome();
        const result = runSetup(CODEX_ONLY, BROWSER_EXECUTABLE, {CODEX_HOME: home, BUN_OPTIONS: `--preload=${preload}`}, fx);
        expect(existsSync(join(home, "skills", "parax-review", "SKILL.md"))).toBe(true);
        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.stderr.split("\n").filter((line) => line === "test build diagnostic")).toHaveLength(1);
        expect(result.stdout).not.toContain("test build diagnostic");
        expect(generatedCodexModel(result.home)).toBe("gpt");
    });

    test("warns that a suffixed gpt-5.6-sol uses the gpt rules", () => {
        const home = codexHome('model = "gpt-5.6-sol-2026-08-01"\n');
        const result = runCodexSetup(CODEX_ONLY, home);
        expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
        expect(result.stderr).toContain("the gpt-5.6-sol rules require the exact name gpt-5.6-sol");
        expect(generatedCodexModel(result.home)).toBe("gpt");
        expect(result.stdout).toContain(`Codex skill model: gpt (from ${join(home, "config.toml")})`);
    }, 30_000);

    test("uses --model over the config for this setup only", () => {
        const config = 'model = "gpt-5.4"\n';
        const home = codexHome(config);
        const result = runCodexSetup([...CODEX_ONLY, "--model", "gpt-5.6-sol"], home);
        expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
        expect(generatedCodexModel(result.home)).toBe("gpt-5.6-sol");
        expect(result.stdout).toContain("Codex skill model: gpt-5.6-sol (from --model)");
        expect(result.stdout).toContain(
            `--model applies to this setup only; to keep it, set model in ${join(home, "config.toml")}`,
        );
        expect(readFileSync(join(home, "config.toml"), "utf8")).toBe(config);
    }, 30_000);

    test("rejects a missing or unknown --model before installing", () => {
        for (const [args, message] of [
            [[...CODEX_ONLY, "--model"], "--model requires a value"],
            [[...CODEX_ONLY, "--model="], "--model requires a value"],
            [[...CODEX_ONLY, "--model", "llama-local"], "unknown model 'llama-local'"],
        ] as const) {
            const result = runCodexSetup([...args], codexHome());
            expect(result.exitCode).not.toBe(0);
            expect(result.stderr).toContain(message);
            expect(existsSync(join(result.home, ".parax", "runtimes", "codex"))).toBe(false);
        }
    }, 30_000);

    test("rejects --model when this setup does not install Codex", () => {
        const result = runSetup(
            ["--host", "claude", "--model", "gpt", "--quiet"],
            BROWSER_EXECUTABLE,
            {CODEX_HOME: codexHome()},
        );
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("--model is only allowed when this setup installs Codex");
        expect(existsSync(join(result.home, ".claude", "skills"))).toBe(false);
    });

    test("Repair regenerates Codex skills with the newly selected model", () => {
        const fx = fixture();
        const home = codexHome();
        const install = runCodexSetup(CODEX_ONLY, home, fx);
        expect(install.exitCode, `${install.stdout}\n${install.stderr}`).toBe(0);
        expect(generatedCodexModel(fx.home)).toBe("gpt");

        writeFileSync(join(home, "config.toml"), 'model = "gpt-5.4"\n');
        const repair = runCodexSetup(["--repair", "--quiet"], home, fx);
        expect(repair.exitCode, `${repair.stdout}\n${repair.stderr}`).toBe(0);
        expect(generatedCodexModel(fx.home)).toBe("gpt-5.4");
        expect(repair.stdout).toContain(`Codex skill model: gpt-5.4 (from ${join(home, "config.toml")})`);

        const override = runCodexSetup(["--repair", "--model=gpt-5.6-sol", "--quiet"], home, fx);
        expect(override.exitCode, `${override.stdout}\n${override.stderr}`).toBe(0);
        expect(generatedCodexModel(fx.home)).toBe("gpt-5.6-sol");
        expect(override.stdout).toContain("Codex skill model: gpt-5.6-sol (from --model)");
    }, 60_000);
});
