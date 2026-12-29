/**
 * @fileoverview 验证 Claude API 中断恢复的状态、分类和进程所有权合同
 */

import {afterEach, beforeEach, describe, expect, spyOn, test} from "bun:test";
import childProcess from "node:child_process";
import {existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs";

import {
    CLAUDE_RECOVERY_WORKER_MARKER,
    cancelClaudeRecovery,
    handleClaudeRecoveryHook,
    inspectClaudeRecovery,
    readClaudeRecoverySession,
    recoveryPaths,
    runClaudeRecoveryWorker,
    stopAllClaudeRecoveryWorkers,
    writeClaudeRecoverySession,
    type ClaudeRecoverySession,
} from "../lib/recovery/claude-recovery.ts";

let home = UNINITIALIZED_DIR;
let stateRoot = "";
let env: NodeJS.ProcessEnv;

/**
 * 构造一条有效的恢复会话状态
 * @param overrides 待覆盖字段
 * @returns 恢复会话状态
 */
function session(overrides: Partial<ClaudeRecoverySession> = {}): ClaudeRecoverySession {
    return {
        version: 1,
        sessionId: "11111111-1111-4111-8111-111111111111",
        skill: "implement",
        cwd: join(home, "project"),
        transcriptPath: join(home, "transcript.jsonl"),
        permissionMode: "default",
        status: "active",
        failures: 0,
        lastError: null,
        updatedAt: "2026-08-28T00:00:00.000Z",
        worker: null,
        ...overrides,
    };
}

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-claude-recovery-state-"));
    stateRoot = join(home, ".parax");
    env = {
        ...process.env,
        HOME: home,
        PARAX_STATE_ROOT: stateRoot,
        PARAX_SUPERVISED_JOB_ID: undefined,
        CLAUDE_CODE_REMOTE: undefined,
        PARAX_RECOVERY_WORKER_TOKEN: undefined,
    };
});

afterEach(() => {
    rmSync(home, {recursive: true, force: true});
});

describe("Claude recovery classification", () => {
    /**
     * 通过真实失败事件验证分类，用当前进程持锁避免启动外部恢复任务
     * @param error 宿主返回的错误
     * @param mode 本次失败事件的权限模式
     */
    function fail(error: unknown, mode: string | undefined) {
        const value = session({permissionMode: mode ?? "default"});
        writeClaudeRecoverySession(value, env);
        const lock = recoveryPaths(env, value.sessionId).lockFile!;
        writeFileSync(lock, JSON.stringify({pid: process.pid, token: "active-launch-lock-token"}));
        handleClaudeRecoveryHook({
            hook_event_name: "StopFailure", error, session_id: value.sessionId,
            cwd: value.cwd, transcript_path: value.transcriptPath, permission_mode: mode,
        }, env);
        return readClaudeRecoverySession(value.sessionId, env);
    }

    test("allows only transient Claude API failures", () => {
        for (const error of ["rate_limit", "overloaded", "server_error"]) {
            expect(fail(error, "default"), error).toMatchObject({status: "waiting", lastError: error, failures: 1});
        }
        for (const error of [
            "authentication_failed",
            "oauth_org_not_allowed",
            "billing_error",
            "invalid_request",
            "model_not_found",
            "max_output_tokens",
            "unknown",
            "",
            undefined,
        ]) {
            expect(fail(error, "default"), String(error)).toMatchObject({status: "failed", lastError: error ?? "unknown", failures: 0});
        }
    });

    test("preserves safe modes without escalating plan or bypass sessions", () => {
        for (const mode of ["default", "acceptEdits", "dontAsk"]) {
            expect(fail("server_error", mode), mode).toMatchObject({status: "waiting", permissionMode: mode, failures: 1});
        }
        for (const mode of ["plan", "bypassPermissions", "delegate", "", undefined]) {
            expect(fail("server_error", mode), String(mode)).toMatchObject({
                status: "failed", failures: 0, lastError: mode === undefined ? "session_mismatch" : "unsafe_permission_mode",
            });
        }
    });
});

describe("Claude recovery state", () => {
    test("a supervised worker leaves a matching manual session and its lock untouched", async () => {
        const worker = {pid: process.pid, token: "worker-token-value-001", startedAt: "2026-08-28T00:00:00.000Z"};
        const value = session({cwd: home, status: "waiting", failures: 1, lastError: "server_error", worker});
        writeClaudeRecoverySession(value, env);
        const lock = recoveryPaths(env, value.sessionId).lockFile!;
        writeFileSync(lock, JSON.stringify({pid: worker.pid, token: worker.token}));
        const cli = join(home, "claude");
        writeFileSync(cli, '#!/bin/sh\ntouch "$HOME/resumed"\n', {mode: 0o755});

        expect(await runClaudeRecoveryWorker(value.sessionId, worker.token, {
            ...env, PARAX_SUPERVISED_JOB_ID: "job-123", PARAX_CLAUDE_RECOVERY_CLI: cli,
            PARAX_CLAUDE_RECOVERY_DELAYS_MS: "0",
        })).toBe(0);
        expect(existsSync(join(home, "resumed"))).toBe(false);
        expect(readClaudeRecoverySession(value.sessionId, env)).toEqual(value);
        expect(JSON.parse(readFileSync(lock, "utf8"))).toEqual({pid: worker.pid, token: worker.token});
    });

    test("writes private session files and reads back the stored fields", () => {
        const value = session();
        writeClaudeRecoverySession(value, env);

        const paths = recoveryPaths(env, value.sessionId);
        expect(readClaudeRecoverySession(value.sessionId, env)).toEqual(value);
        expect(statSync(paths.root).mode & 0o777).toBe(0o700);
        expect(statSync(paths.sessionFile!).mode & 0o777).toBe(0o600);
        expect(readFileSync(paths.sessionFile!, "utf8")).toBe(`${JSON.stringify(value, null, 2)}\n`);
    });

    test("rejects path traversal and malformed state instead of guessing", () => {
        expect(() => recoveryPaths(env, "../outside")).toThrow("Invalid Claude session id");
        const invalid = session({failures: -1});
        expect(() => writeClaudeRecoverySession(invalid, env)).toThrow("Invalid Claude recovery state");
        expect(readClaudeRecoverySession("missing-session", env)).toBeNull();
    });

    test("rejects nested and cross-file recovery identity drift", () => {
        const value = session({
            status: "resuming",
            worker: {
                pid: process.pid,
                token: "worker-token-value-001",
                startedAt: "2026-08-28T00:00:00.000Z",
            },
        });
        writeClaudeRecoverySession(value, env);
        const path = recoveryPaths(env, value.sessionId).sessionFile!;
        const original = readFileSync(path, "utf8");
        const mutations: Array<{
            label: string;
            mutate: (stored: Record<string, unknown>) => void;
        }> = [
            {
                label: "session-id",
                mutate: (stored) => {
                    stored.sessionId = "22222222-2222-4222-8222-222222222222";
                },
            },
            {
                label: "worker-field",
                mutate: (stored) => {
                    (stored.worker as Record<string, unknown>).unexpected = true;
                },
            },
            {
                label: "worker-token",
                mutate: (stored) => {
                    (stored.worker as Record<string, unknown>).token = "unsafe token value";
                },
            },
            {
                label: "worker-time",
                mutate: (stored) => {
                    (stored.worker as Record<string, unknown>).startedAt =
                        "2026-08-29T00:00:00.000Z";
                },
            },
            {
                label: "active-worker",
                mutate: (stored) => {
                    stored.status = "active";
                },
            },
            {
                label: "resuming-without-worker",
                mutate: (stored) => {
                    stored.worker = null;
                },
            },
        ];
        const accepted: string[] = [];
        for (const mutation of mutations) {
            const stored = JSON.parse(original) as Record<string, unknown>;
            mutation.mutate(stored);
            writeFileSync(path, `${JSON.stringify(stored, null, 2)}\n`);
            if (readClaudeRecoverySession(value.sessionId, env) !== null) {
                accepted.push(mutation.label);
            }
        }
        expect(accepted).toEqual([]);
        expect(() => writeClaudeRecoverySession({
            ...value,
            worker: {
                ...value.worker!,
                token: "unsafe token value",
            },
        }, env)).toThrow(/state/i);
    });

    test("reports active sessions and counts a waiting session without a worker as stale", () => {
        const value = session();
        writeClaudeRecoverySession(value, env);
        expect(inspectClaudeRecovery(env)).toMatchObject({
            sessions: 1,
            waiting: 0,
            resuming: 0,
            stale: 0,
            malformed: 0,
            records: [{
                sessionId: value.sessionId,
                skill: "implement",
                status: "active",
                failures: 0,
                lastError: null,
                workerPid: null,
            }],
        });

        writeClaudeRecoverySession({...value, status: "waiting"}, env);
        expect(inspectClaudeRecovery(env)).toMatchObject({
            sessions: 1,
            waiting: 1,
            resuming: 0,
            stale: 1,
            malformed: 0,
        });
    });

    test("keeps a pending launch but fails an abandoned wait without replaying it", () => {
        const value = session({status: "waiting", failures: 1, lastError: "server_error"});
        writeClaudeRecoverySession(value, env);
        const failure = {
            hook_event_name: "StopFailure", error: "server_error", session_id: value.sessionId,
            cwd: value.cwd, transcript_path: value.transcriptPath, permission_mode: value.permissionMode,
        };
        const lock = recoveryPaths(env, value.sessionId).lockFile!;
        writeFileSync(lock, JSON.stringify({pid: process.pid, token: "active-launch-lock-token"}));
        expect(handleClaudeRecoveryHook(failure, env).output).toBeUndefined();
        expect(JSON.parse(readFileSync(lock, "utf8"))).toEqual({pid: process.pid, token: "active-launch-lock-token"});
        expect(readClaudeRecoverySession(value.sessionId, env)).toEqual(value);
        rmSync(lock);
        expect(handleClaudeRecoveryHook(failure, env).output).toBeUndefined();
        expect(existsSync(lock)).toBe(false);
        expect(readClaudeRecoverySession(value.sessionId, env)).toMatchObject({
            status: "failed", lastError: "stale_worker", failures: 1, worker: null,
        });
    });

    test("cleans a dead worker without reporting a refusal or stale state", () => {
        const value = session({
            status: "waiting",
            worker: {pid: 2_147_483_647, token: "dead-worker-token-0001", startedAt: "2026-08-28T00:00:00.000Z"},
        });
        writeClaudeRecoverySession(value, env);
        expect(stopAllClaudeRecoveryWorkers(env)).toEqual({refused: 0, stale: 0});
        expect(existsSync(recoveryPaths(env, value.sessionId).sessionFile!)).toBe(false);
    });

    test("recognizes a Windows worker through CIM and falls back to WMIC on query failure", () => {
        const worker = {pid: process.pid, token: "worker-token-value-001", startedAt: "2026-08-28T00:00:00.000Z"};
        const value = session({status: "resuming", worker});
        writeClaudeRecoverySession(value, env);
        const command = `bun worker ${value.sessionId} ${worker.token} ${CLAUDE_RECOVERY_WORKER_MARKER}`;
        const platform = process.platform;
        const query = spyOn(childProcess, "execFileSync");
        try {
            Object.defineProperty(process, "platform", {value: "win32"});
            query.mockReturnValueOnce(command);
            expect(inspectClaudeRecovery(env)).toMatchObject({resuming: 1, stale: 0});
            expect(query.mock.calls[0]?.[0]).toBe("powershell.exe");
            expect(query.mock.calls[0]?.[1]).toContainEqual(expect.stringContaining(`Get-CimInstance Win32_Process -Filter 'ProcessId=${worker.pid}'`));
            query.mockImplementationOnce(() => {
                throw new Error("CIM unavailable");
            });
            query.mockReturnValueOnce(`CommandLine=${command}`);
            expect(inspectClaudeRecovery(env).stale).toBe(0);
            expect(query.mock.calls[2]?.[0]).toBe("wmic");
            query.mockReturnValueOnce(command.replace(worker.token, "foreign-worker-token"));
            expect(inspectClaudeRecovery(env).stale).toBe(1);
        } finally {
            Object.defineProperty(process, "platform", {value: platform});
            query.mockRestore();
        }
    });

    test("does not signal a foreign process from an unverified state record", () => {
        const value = session({
            status: "resuming",
            worker: {
                pid: process.pid,
                token: "foreign-worker-token-0001",
                startedAt: "2026-08-28T00:00:00.000Z",
            },
        });
        writeClaudeRecoverySession(value, env);

        const result = cancelClaudeRecovery(value.sessionId, env);
        expect(result).toEqual({cancelled: false, reason: "worker identity mismatch"});
        expect(readClaudeRecoverySession(value.sessionId, env)).toEqual(value);
    });

    test("rejects invalid cancellation ids and removes dead worker state", () => {
        expect(cancelClaudeRecovery("../outside", env)).toEqual({
            cancelled: false,
            reason: "invalid session id",
        });

        const value = session({
            status: "resuming",
            worker: {
                pid: 2_147_483_647,
                token: "dead-worker-token-000000001",
                startedAt: "2026-08-28T00:00:00.000Z",
            },
        });
        writeClaudeRecoverySession(value, env);

        expect(cancelClaudeRecovery(value.sessionId, env)).toEqual({
            cancelled: true,
            reason: "stale worker state removed",
        });
        expect(existsSync(recoveryPaths(env, value.sessionId).sessionFile!)).toBe(false);
    });
});
