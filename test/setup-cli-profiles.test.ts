/**
 * @fileoverview 验证非交互安装方案参数和 Config 保留行为
 */

import {afterEach, describe, expect, test} from "bun:test";
import {spawn} from "node:child_process";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter, join, relative} from "node:path";
import {chromium} from "playwright";

import {
    CLAUDE_RECOVERY_WORKER_MARKER,
    readClaudeRecoverySession,
    writeClaudeRecoverySession,
} from "../lib/claude-recovery.ts";
import {lifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const SETUP = join(ROOT, "setup.ts");
const roots: string[] = [];
const BROWSER_EXECUTABLE = process.env.PARAX_BROWSER_EXECUTABLE_PATH
    ?? Bun.which("google-chrome")
    ?? Bun.which("chromium")
    ?? Bun.which("chromium-browser")
    ?? chromium.executablePath();

type Result = {exitCode: number; stdout: string; stderr: string};

/**
 * 创建带伪造 Claude CLI 的隔离安装目录
 * @returns HOME 和 PATH
 */
function fixture(): {sandbox: string; home: string; path: string} {
    const sandbox = mkdtempSync(join(tmpdir(), "parax-setup-profile-"));
    roots.push(sandbox);
    const home = join(sandbox, "home");
    const bin = join(sandbox, "bin");
    mkdirSync(home, {recursive: true});
    mkdirSync(bin, {recursive: true});
    const claude = join(bin, "claude");
    const contextModePlugin = join(home, ".fake-context-mode-plugin");
    const contextModeMarketplace = join(home, ".fake-context-mode-marketplace");
    writeFileSync(claude, `#!/bin/sh
set -eu
args="$*"
if [ -n "\${CM_FAIL_MATCH:-}" ]; then
  case "$args" in *"$CM_FAIL_MATCH"*) printf '%s\\n' 'forced plugin failure' >&2; exit 7 ;; esac
fi
case "$args" in
  "plugin list --json")
    if [ -f "${contextModePlugin}" ]; then
      printf '%s\\n' '[{"id":"context-mode@context-mode","version":"1.0.169","enabled":true}]'
    else
      printf '%s\\n' '[]'
    fi
    ;;
  "plugin marketplace list --json")
    if [ -f "${contextModeMarketplace}" ]; then
      printf '%s\\n' '[{"name":"context-mode","repo":"mksglu/context-mode"}]'
    else
      printf '%s\\n' '[]'
    fi
    ;;
  "plugin marketplace add --scope user mksglu/context-mode")
    touch "${contextModeMarketplace}"
    ;;
  "plugin install --scope user --yes context-mode@context-mode")
    touch "${contextModePlugin}"
    ;;
esac
`);
    chmodSync(claude, 0o755);
    return {sandbox, home, path: `${bin}${delimiter}${process.env.PATH ?? ""}`};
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
            ...process.env,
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
    const skill = readFileSync(join(home, ".codex", "parax", "codex-skills", "parax-review", "SKILL.md"), "utf8");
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
    writeFileSync(codex, `#!/bin/sh
case "$*" in
  "plugin list --json") printf '%s\\n' '{"installed":[]}' ;;
  "plugin marketplace list --json") printf '%s\\n' '{"marketplaces":[]}' ;;
esac
`);
    chmodSync(codex, 0o755);
    return runSetup(args, BROWSER_EXECUTABLE, {CODEX_HOME: home}, fx);
}

// 只装 Codex、不装可选能力
const CODEX_ONLY = ["--host", "codex", "--custom", "--with", "none", "--quiet"];

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("non-interactive Setup profiles", () => {
    test("requires explicit Custom capabilities", () => {
        const result = runSetup(["--host", "claude", "--custom", "--quiet"]);
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("requires --with");
        expect(existsSync(join(result.home, ".claude", "skills"))).toBe(false);
    });

    test("rejects profile and repair argument conflicts before writes", () => {
        for (const args of [
            ["--host", "claude", "--default", "--with", "context-mode", "--quiet"],
            ["--repair", "--default", "--quiet"],
        ]) {
            const result = runSetup(args);
            expect(result.exitCode).not.toBe(0);
            expect(existsSync(join(result.home, ".claude", "skills"))).toBe(false);
        }
    });

    test("lets Custom skip Browser without trying to install Chromium", () => {
        const result = runSetup(
            ["--host", "claude", "--custom", "--with", "none", "--quiet"],
            "/missing/parax-custom-browser",
        );
        expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
        expect(result.stdout).toContain("Playwright Chromium: skipped");
        expect(result.stderr).not.toContain("Playwright Chromium install failed");
    });

    test("waits for the setup transaction before changing host files", async () => {
        const fx = fixture();
        const stateRoot = join(fx.home, ".parax");
        const lockPath = join(stateRoot, "setup.lock");
        mkdirSync(lockPath, {recursive: true});
        writeFileSync(join(lockPath, "owner.json"), `${JSON.stringify({
            pid: process.pid,
            token: "setup-cli-profile-test",
            createdAt: Date.now(),
        })}\n`);
        const child = Bun.spawn([
            process.execPath,
            SETUP,
            "--host",
            "claude",
            "--custom",
            "--with",
            "none",
            "--quiet",
        ], {
            cwd: ROOT,
            env: {
                ...process.env,
                ...lifecycleEnvironment(fx.sandbox, {
                    HOME: fx.home,
                    CLAUDE_CONFIG_DIR: join(fx.home, ".claude"),
                    PARAX_STATE_ROOT: stateRoot,
                    PARAX_BROWSER_EXECUTABLE_PATH: "/missing/parax-custom-browser",
                    PATH: fx.path,
                }),
            },
            stdin: "ignore",
            stdout: "pipe",
            stderr: "pipe",
        });
        const runtimeFile = join(fx.home, ".parax", "runtime", "bin", "parax.ts");
        let exited = false;
        void child.exited.then(() => { exited = true; });
        try {
            for (let attempt = 0; attempt < 300 && !exited && !existsSync(runtimeFile); attempt++) {
                await Bun.sleep(10);
            }
            expect(exited, "setup completed while another process held its transaction lock").toBe(false);
            expect(existsSync(runtimeFile), "setup changed host files before lock release").toBe(false);
        } finally {
            rmSync(lockPath, {recursive: true, force: true});
        }
        const [exitCode, stdout, stderr] = await Promise.all([
            child.exited,
            new Response(child.stdout).text(),
            new Response(child.stderr).text(),
        ]);
        expect(exitCode, `${stdout}\n${stderr}`).toBe(0);
        expect(existsSync(runtimeFile)).toBe(true);
    });

    test("installs an explicitly selected Context Mode add-on without Browser", () => {
        const result = runSetup(
            ["--host", "claude", "--custom", "--with", "context-mode", "--quiet"],
            "/missing/parax-custom-browser",
        );
        expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
        expect(result.stdout).toContain("Context Mode: ready");
        expect(result.stdout).toContain("Context Mode for Claude Code: installed and verified");
        expect(existsSync(join(result.home, ".fake-context-mode-plugin"))).toBe(true);
        expect(JSON.parse(readFileSync(
            join(result.home, ".parax", "context-mode-setup.json"),
            "utf8",
        ))).toMatchObject({managedHosts: ["claude"]});
        expect(result.stdout).toContain("Playwright Chromium: skipped");
    });

    test("keeps the host installation when optional Context Mode fails", () => {
        const result = runSetup(
            ["--host", "claude", "--custom", "--with", "context-mode", "--quiet"],
            "/missing/parax-custom-browser",
            {CM_FAIL_MATCH: "plugin install"},
        );
        expect(result.exitCode).toBe(1);
        expect(result.stdout).toContain("Claude Code: ready");
        expect(result.stdout).toContain("Context Mode: failed");
        expect(result.stderr).toContain("forced plugin failure");
        expect(existsSync(
            join(result.home, ".claude", "skills", "parax", "skills", "plan", "SKILL.md"),
        )).toBe(true);
        expect(existsSync(join(result.home, ".parax", "context-mode-setup.json"))).toBe(false);
    });

    test("shows ask as the fresh Default branch creation method", () => {
        const result = runSetup([
            "--host",
            "claude",
            "--default",
            "--quiet",
        ]);
        expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
        expect(result.stdout).toContain("Branch creation: Ask each time");
    });

    test("installs an explicitly selected missing host integration and reports it unavailable", () => {
        const fx = fixture();
        const emptyBin = join(fx.sandbox, "empty-bin");
        mkdirSync(emptyBin, {recursive: true});
        const child = Bun.spawnSync([
            process.execPath,
            SETUP,
            "--host",
            "claude",
            "--custom",
            "--with",
            "none",
            "--quiet",
        ], {
            cwd: ROOT,
            env: {
                ...process.env,
                ...lifecycleEnvironment(fx.sandbox, {
                    HOME: fx.home,
                    CLAUDE_CONFIG_DIR: join(fx.home, ".claude"),
                    PARAX_STATE_ROOT: join(fx.home, ".parax"),
                    PARAX_BROWSER_EXECUTABLE_PATH: "/missing/parax-custom-browser",
                    PATH: emptyBin,
                }),
            },
            stdin: "ignore",
            stdout: "pipe",
            stderr: "pipe",
        });
        expect(child.exitCode).toBe(1);
        expect(child.stdout.toString(), child.stderr.toString())
            .toContain("integration installed; host CLI not detected");
        expect(existsSync(
            join(fx.home, ".claude", "skills", "parax", "skills", "plan", "SKILL.md"),
        )).toBe(true);
    });

    test("refuses to downgrade a newer owned runtime before changing files",() => {
        const fx = fixture();
        const runtime = join(fx.home,".parax","runtime");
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
            "--custom",
            "--with",
            "none",
            "--quiet",
        ],{
            cwd: ROOT,
            env: {
                ...process.env,
                ...lifecycleEnvironment(fx.sandbox,{
                    HOME: fx.home,
                    CLAUDE_CONFIG_DIR: join(fx.home,".claude"),
                    PARAX_STATE_ROOT: join(fx.home,".parax"),
                    PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE,
                    PATH: fx.path,
                }),
            },
            stdin: "ignore",
            stdout: "pipe",
            stderr: "pipe",
        });
        expect(child.exitCode).not.toBe(0);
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
        const childEnv = {
            ...process.env,
            ...lifecycleEnvironment(fx.sandbox, {
                HOME: fx.home,
                CLAUDE_CONFIG_DIR: join(fx.home, ".claude"),
                PARAX_STATE_ROOT: stateRoot,
                PARAX_BROWSER_EXECUTABLE_PATH: "/missing/parax-custom-browser",
                PATH: fx.path,
            }),
        };
        const worker = spawn(
            process.execPath,
            [
                "-e",
                "setInterval(() => {}, 1000);",
                CLAUDE_RECOVERY_WORKER_MARKER,
                sessionId,
                token,
            ],
            {cwd: ROOT, detached: true, stdio: "ignore"},
        );
        worker.unref();
        const stopped = new Promise<boolean>((resolveStopped) => {
            worker.once("exit", () => resolveStopped(true));
        });
        try {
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
                "--custom",
                "--with",
                "none",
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

    test("preserves explicit Config values during Default installation", () => {
        const fx = fixture();
        const configDir = join(fx.home, ".parax");
        const configPath = join(configDir, "config.json");
        mkdirSync(configDir, {recursive: true});
        const initial = JSON.stringify({
            branch_naming_default: "smart",
            codex_reviews: "disabled",
            claude_api_recovery: "false",
            question_tuning: "true",
        });
        writeFileSync(configPath, initial);
        const child = Bun.spawnSync([
            process.execPath,
            SETUP,
            "--host",
            "claude",
            "--default",
            "--quiet",
        ], {
            cwd: ROOT,
            env: {
                ...process.env,
                ...lifecycleEnvironment(fx.sandbox, {
                    HOME: fx.home,
                    CLAUDE_CONFIG_DIR: join(fx.home, ".claude"),
                    PARAX_STATE_ROOT: configDir,
                    PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE,
                    PATH: fx.path,
                }),
            },
            stdin: "ignore",
            stdout: "pipe",
            stderr: "pipe",
        });
        expect(child.exitCode, `${child.stdout}\n${child.stderr}`).toBe(0);
        expect(readFileSync(configPath, "utf8")).toBe(initial);
        expect(child.stdout.toString()).toContain("Branch creation: Smart suggestions");
        expect(child.stdout.toString()).toContain("Codex second-opinion reviews: Disabled");
        expect(child.stdout.toString()).toContain("Claude API failure recovery: Off");
        expect(child.stdout.toString()).not.toContain("Question tuning:");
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

    test("warns and uses gpt for each Codex config problem", () => {
        const unreadable = codexHome();
        mkdirSync(join(unreadable, "config.toml"));
        for (const [home, warning] of [
            [relative(ROOT, codexHome()), "is not an absolute path"],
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
                expect(result.stderr).toContain(`${join(home, "config.toml")} is not valid TOML: `);
                expect(result.stderr).toContain("TOML Parse error: Unterminated array; expected ']'; Codex skills use the gpt model rules.");
                expect(readFileSync(join(home, "config.toml"), "utf8")).toBe("model = [");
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
            expect(existsSync(join(result.home, ".codex", "parax"))).toBe(false);
        }
    }, 30_000);

    test("rejects --model when this setup does not install Codex", () => {
        const result = runSetup(
            ["--host", "claude", "--custom", "--with", "none", "--model", "gpt", "--quiet"],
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
