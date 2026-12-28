/**
 * @fileoverview 验证 Claude 恢复功能的公开配置和安装生命周期接线
 */

import {describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {lifecyclePath} from "./helpers/lifecycle-isolation.ts";
import {applyConfigChanges, currentConfigMenuSpecs} from "../lib/config/store.ts";
import {resolveGet, validateSet} from "../lib/config/settings.ts";
import {isApiRecoveryEnabled} from "../lib/recovery/recovery.ts";
import {isProcessAlive} from "../lib/platform/process.ts";
import {
    cancelClaudeRecovery, CLAUDE_RECOVERY_WORKER_MARKER, handleClaudeRecoveryHook, recoveryPaths, writeClaudeRecoverySession,
} from "../lib/recovery/claude-recovery.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 读取仓库文件
 * @param path 仓库相对路径
 * @returns 文件正文
 */
function source(path: string): string {
    return readFileSync(join(ROOT, path), "utf8");
}

describe("Claude recovery public configuration", () => {
    test("supervised expansion hands off without disabling recovery or creating state", () => {
        const home = mkdtempSync(join(tmpdir(), "parax-recovery-"));
        try {
            const env = {HOME: home, PARAX_SUPERVISED_JOB_ID: "job-123"};
            expect(isApiRecoveryEnabled(env)).toBe(true);
            expect(handleClaudeRecoveryHook({
                hook_event_name: "UserPromptExpansion", session_id: "manual", cwd: home,
                permission_mode: "default", transcript_path: join(home, "transcript.jsonl"),
                expansion_type: "slash_command", command_source: "plugin", command_name: "parax:implement",
            }, env).output).toBeUndefined();
            expect(existsSync(recoveryPaths(env).root)).toBe(false);
        } finally {
            rmSync(home, {recursive: true, force: true});
        }
    });

    test("defaults to on and remains visible in parax config", () => {
        expect(resolveGet({}, "api_recovery_enabled")).toBe("true");
        expect(validateSet("api_recovery_enabled", "true")).toBeNull();
        expect(validateSet("api_recovery_enabled", "false")).toBeNull();
        expect(validateSet("api_recovery_enabled", "yes")).toContain("allowed: true | false");

        const spec = currentConfigMenuSpecs(ROOT, {PARAX_STATE_ROOT: join(tmpdir(), `parax-recovery-defaults-${crypto.randomUUID()}`)})
            .find(({key}) => key === "api_recovery_enabled");
        expect(spec).toMatchObject({
            key: "api_recovery_enabled",
            current: "true",
            defaultValue: "true",
            source: "default",
            values: ["true", "false"],
        });
    });

    test("the interactive recovery setting has a display label and respects the stored value", () => {
        const home = mkdtempSync(join(tmpdir(), "parax-recovery-menu-"));
        try {
            const env = {PARAX_STATE_ROOT: home};
            applyConfigChanges([{key: "api_recovery_enabled", action: "set", label: "Recovery", previous: "true", value: "false"}], env);
            const spec = currentConfigMenuSpecs(home, env).find(({key}) => key === "api_recovery_enabled");
            expect(spec).toMatchObject({current: "false", source: "set"});
            expect(spec?.label.trim()).toBeTruthy();
            expect(spec?.label).not.toBe("api_recovery_enabled");
        } finally {
            rmSync(home, {recursive: true, force: true});
        }
    });
});

describe("Claude recovery lifecycle ownership", () => {
    test("the public CLI exposes status and cancellation without changing Skill invocation", () => {
        const cli = source("bin/parax.ts");
        expect(cli).toContain('recovery: join(ROOT, "bin", "parax-recovery.ts")');
        expect(cli).toContain("Usage: parax <setup|config|branch|doctor|upgrade|uninstall|recovery|search|export> [options]");
        expect(cli).toContain("recovery status");
        expect(cli).toContain("recovery cancel <session-id>");
    });

    test("the public status command runs with an isolated empty state root", () => {
        const home = mkdtempSync(join(tmpdir(), "parax-recovery-cli-"));
        try {
            const result = Bun.spawnSync([
                process.execPath,
                join(ROOT, "bin", "parax.ts"),
                "recovery",
                "status",
            ], {
                cwd: ROOT,
                env: {
                    PATH: lifecyclePath(home),
                    GEMINI_HOME: join(home, ".gemini"),
                    HOME: home,
                    CLAUDE_CONFIG_DIR: join(home, ".claude"),
                    CODEX_HOME: join(home, ".codex"),
                    PARAX_STATE_ROOT: join(home, ".parax"),
                },
                stdin: "ignore",
                stdout: "pipe",
                stderr: "pipe",
            });
            expect(result.exitCode, result.stderr.toString()).toBe(0);
            expect(JSON.parse(result.stdout.toString())).toEqual({
                sessions: 0,
                waiting: 0,
                resuming: 0,
                stale: 0,
                malformed: 0,
                records: [],
            });

            const invalid = Bun.spawnSync([
                process.execPath,
                join(ROOT, "bin", "parax.ts"),
                "recovery",
                "cancel",
                "../outside",
            ], {
                cwd: ROOT,
                env: {
                    PATH: lifecyclePath(home),
                    GEMINI_HOME: join(home, ".gemini"),
                    HOME: home,
                    CLAUDE_CONFIG_DIR: join(home, ".claude"),
                    CODEX_HOME: join(home, ".codex"),
                    PARAX_STATE_ROOT: join(home, ".parax"),
                },
                stdin: "ignore",
                stdout: "pipe",
                stderr: "pipe",
            });
            expect(invalid.exitCode).toBe(1);
            expect(JSON.parse(invalid.stdout.toString())).toEqual({
                cancelled: false,
                reason: "invalid session id",
            });
        } finally {
            rmSync(home, {recursive: true, force: true});
        }
    });

    test("cancellation preserves ownership while a member of the original worker group survives", async () => {
        const home = mkdtempSync(join(tmpdir(), "parax-recovery-group-"));
        const env = {HOME: home, PARAX_STATE_ROOT: join(home, "state")};
        const sessionId = "group-cancel";
        const token = "group-cancel-worker-token";
        const paths = recoveryPaths(env, sessionId);
        const member = `process.on("SIGTERM", () => {}); console.log(process.pid); await Bun.sleep(15000);`;
        const worker = Bun.spawn([process.execPath, "-e", `
            Bun.spawn([process.execPath, "-e", ${JSON.stringify(member)}], {stdout: "inherit"});
            await Bun.sleep(15000);
        `, CLAUDE_RECOVERY_WORKER_MARKER, sessionId, token], {cwd: home, detached: true, stdout: "pipe"});
        let pid = 0;
        try {
            pid = Number(new TextDecoder().decode((await worker.stdout.getReader().read()).value));
            expect(isProcessAlive(pid)).toBe(true);
            const startedAt = new Date().toISOString();
            writeClaudeRecoverySession({
                version: 1, sessionId, skill: "review", cwd: home, transcriptPath: join(home, "transcript.jsonl"),
                permissionMode: "default", status: "resuming", failures: 1, lastError: "server_error", updatedAt: startedAt,
                worker: {pid: worker.pid, token, startedAt},
            }, env);
            writeFileSync(paths.lockFile!, JSON.stringify({pid: worker.pid, token}));
            const result = cancelClaudeRecovery(sessionId, env);
            expect(isProcessAlive(worker.pid)).toBe(false);
            if (process.platform === "win32") {
                expect(result.cancelled).toBe(true);
                expect(isProcessAlive(pid)).toBe(false);
            } else {
                expect(isProcessAlive(pid)).toBe(true);
                expect(result).toEqual({cancelled: false, reason: "worker did not stop"});
                expect(existsSync(paths.sessionFile!)).toBe(true);
                expect(existsSync(paths.lockFile!)).toBe(true);
            }
        } finally {
            if (isProcessAlive(pid)) {
                process.kill(pid, "SIGKILL");
            }
            if (isProcessAlive(worker.pid)) {
                worker.kill();
            }
            await worker.exited;
            rmSync(home, {recursive: true, force: true});
        }
    }, 10000);

    test("Setup refresh stops owned workers before replacing the Claude runtime", () => {
        const setup = source("setup.ts");
        const start = setup.indexOf("function installClaude(");
        const end = setup.indexOf("\n}", start);
        const block = setup.slice(start, end);
        expect(block).toContain("stopAllClaudeRecoveryWorkers");
        expect(block.indexOf("stopAllClaudeRecoveryWorkers"))
            .toBeLessThan(block.indexOf("installRuntime(host, CLAUDE_RUNTIME_ROOT"));
        const runtime = setup.slice(setup.indexOf("function installRuntime("));
        expect(runtime.indexOf("resolveRuntimeDependencies()")).toBeGreaterThan(-1);
        expect(runtime.indexOf("resolveRuntimeDependencies()")).toBeLessThan(runtime.indexOf("copyHostRuntimeAssets(host"));
    });

    test("Doctor reports malformed recovery state without changing it", () => {
        const home = mkdtempSync(join(tmpdir(), "parax-recovery-doctor-"));
        const stateRoot = join(home, ".parax");
        const sessions = join(stateRoot, "claude-recovery", "sessions");
        const malformed = join(sessions, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.json");
        try {
            mkdirSync(sessions, {recursive: true});
            writeFileSync(malformed, "{broken\n");
            const result = Bun.spawnSync([
                process.execPath,
                join(ROOT, "bin", "parax.ts"),
                "doctor",
            ], {
                cwd: ROOT,
                env: {
                    PATH: lifecyclePath(home),
                    GEMINI_HOME: join(home, ".gemini"),
                    HOME: home,
                    CLAUDE_CONFIG_DIR: join(home, ".claude"),
                    CODEX_HOME: join(home, ".codex"),
                    PARAX_STATE_ROOT: stateRoot,
                },
                stdin: "ignore",
                stdout: "pipe",
                stderr: "pipe",
            });
            const output = `${result.stdout.toString()}\n${result.stderr.toString()}`;
            expect(result.exitCode).toBe(1);
            expect(output).toContain("Claude API recovery state");
            expect(output).toContain("1 malformed");
            expect(readFileSync(malformed, "utf8")).toBe("{broken\n");
        } finally {
            rmSync(home, {recursive: true, force: true});
        }
    });

    test("Uninstall stops only verified recovery workers before state removal", () => {
        const uninstall = source("bin/parax-uninstall.ts");
        expect(uninstall).toContain("inspectClaudeRecovery");
        const stop = uninstall.indexOf("!agyOnly && !stopRecoveryWorkers()");
        const removal = uninstall.indexOf("rmSync(target");
        expect(stop).toBeGreaterThan(-1);
        expect(stop).toBeLessThan(removal);
        expect(uninstall.slice(0, stop)).toContain("recoveryStop.refused > 0");
    });

    test("the bilingual README states scope default and hard-hang boundary", () => {
        const english = source("README.md");
        const chinese = source("README.zh-CN.md");
        expect(english).toContain("Claude API recovery");
        expect(english).toContain("enabled by default");
        expect(english).toContain("StopFailure");
        expect(chinese).toContain("Claude API 中断恢复");
        expect(chinese).toContain("新安装默认开启");
        expect(chinese).toContain("StopFailure");
    });
});
