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
import {delimiter, join} from "node:path";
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
    writeFileSync(claude, "#!/bin/sh\nexit 0\n");
    chmodSync(claude, 0o755);
    return {sandbox, home, path: `${bin}${delimiter}${process.env.PATH ?? ""}`};
}

/**
 * 在隔离环境运行 Setup
 * @param args Setup 参数
 * @param executablePath Browser 可执行文件
 * @returns 命令结果和 HOME
 */
function runSetup(
    args: string[],
    executablePath = BROWSER_EXECUTABLE,
): Result & {home: string} {
    const fx = fixture();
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
            ["--host", "claude", "--default", "--with", "codegraph", "--quiet"],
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
            installation: {method: "npm",mode: "global"},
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
                updatedAt: new Date().toISOString(),
                worker: {
                    pid: worker.pid!,
                    token,
                    startedAt: new Date().toISOString(),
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
        writeFileSync(configPath, JSON.stringify({
            artifact_scope_default: "shared",
            branch_naming_default: "smart",
            claude_api_recovery: "false",
            question_tuning: "true",
        }));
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
        expect(JSON.parse(readFileSync(configPath, "utf8"))).toEqual({
            artifact_scope_default: "shared",
            branch_naming_default: "smart",
            claude_api_recovery: "false",
            question_tuning: "true",
        });
        expect(child.stdout.toString()).toContain(
            "Collaboration artifacts (TODOS.md, CLAUDE.md, design files): Shared with the project",
        );
        expect(child.stdout.toString()).toContain("Branch creation: Smart suggestions");
        expect(child.stdout.toString()).toContain("Claude API failure recovery: Off");
        expect(child.stdout.toString()).toContain("Question tuning: On");
    });
});
