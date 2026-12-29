/**
 * @fileoverview 验证 Claude 全局恢复 Hook 的正常、异常和并发场景
 */

import {Database} from "bun:sqlite";
import {afterAll, afterEach, beforeAll, beforeEach, describe, expect, test} from "bun:test";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    renameSync,
    statSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter, join} from "node:path";
import {spawnSync} from "node:child_process";

import {isProcessAlive} from "../lib/platform/process.ts";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";
import {
    cancelClaudeRecovery,
    CLAUDE_RECOVERY_WORKER_MARKER,
    readClaudeRecoverySession,
    recoveryPaths,
    writeClaudeRecoverySession,
    type ClaudeRecoverySession,
} from "../lib/recovery/claude-recovery.ts";

const ROOT = join(import.meta.dir, "..");
const HOOK = join(ROOT, "hooks", "claude", "recovery-hook");
const WINDOWS = process.platform === "win32";
const HOOK_COMMAND = WINDOWS ? [process.env.ComSpec!, "/d", "/s", "/c", `""${HOOK}.cmd""`] : [HOOK];
const HOOKS_CONFIG = join(ROOT, "hooks", "claude", "hooks.json");
const SESSION_ID = "22222222-2222-4222-8222-222222222222";

let home = "";
let project = UNINITIALIZED_DIR;
let transcript = "";
let fakeBin = "";
let fakeClaude = "";
let callLog = "";
let env: NodeJS.ProcessEnv;

/**
 * 等待条件成立并保留明确超时
 * @param predicate 完成条件
 * @param label 等待内容
 */
async function waitFor(predicate: () => boolean, label: string): Promise<void> {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
        if (predicate()) {
            return;
        }
        await Bun.sleep(25);
    }
    throw new Error(`Timed out waiting for ${label}`);
}

/**
 * 写入恢复功能开关
 * @param enabled 是否开启
 */
function writeConfig(enabled: boolean): void {
    const set = Bun.spawnSync([process.execPath, join(ROOT, "bin/parax-config.ts"), "set", "api_recovery_enabled", String(enabled)], {env});
    expect(set.exitCode, set.stderr.toString()).toBe(0);
}

/**
 * 构造一个 Hook 公共输入
 * @param overrides 待覆盖字段
 * @returns Hook 输入
 */
function payload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        session_id: SESSION_ID,
        transcript_path: transcript,
        cwd: project,
        permission_mode: "default",
        ...overrides,
    };
}

/**
 * 执行恢复 Hook
 * @param input Hook 输入或原始文本
 * @param overrides 环境覆盖
 * @returns 进程结果
 */
function runHook(
    input: unknown,
    overrides: NodeJS.ProcessEnv = {},
): {status: number | null; stdout: string; stderr: string} {
    const result = spawnSync(HOOK_COMMAND[0]!, HOOK_COMMAND.slice(1), {
        windowsVerbatimArguments: WINDOWS,
        input: typeof input === "string" ? input : JSON.stringify(input),
        encoding: "utf8",
        timeout: 5000,
        env: {...env, ...overrides},
    });
    return {
        status: result.status,
        stdout: result.stdout ?? "",
        stderr: result.stderr ?? "",
    };
}

/**
 * 登记一个正在执行的 ParaX Skill
 * @param sessionId Claude 会话编号
 * @param permissionMode Claude 权限模式
 */
function arm(sessionId = SESSION_ID, permissionMode = "default"): void {
    const result = runHook(payload({
        session_id: sessionId,
        permission_mode: permissionMode,
        hook_event_name: "UserPromptExpansion",
        expansion_type: "slash_command",
        command_name: "parax:implement",
        command_args: "",
        command_source: "plugin",
        prompt: "/parax:implement",
    }));
    expect(result.status, result.stderr).toBe(0);
}

/**
 * 读取假的 Claude 调用记录
 * @returns 调用记录
 */
function calls(): Array<Record<string, unknown>> {
    if (!existsSync(callLog)) {
        return [];
    }
    return readFileSync(callLog, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>);
}

/**
 * 返回当前状态并要求其存在
 * @param sessionId Claude 会话编号
 * @returns 恢复状态
 */
function state(sessionId = SESSION_ID): ClaudeRecoverySession {
    const value = readClaudeRecoverySession(sessionId, env);
    expect(value).not.toBeNull();
    return value!;
}

beforeAll(async () => {
    fakeBin = mkdtempSync(join(tmpdir(), "parax-fake-cli-"));
    const script = join(fakeBin, WINDOWS ? "claude.ts" : "claude");
    writeFileSync(script, `#!/usr/bin/env bun
import {appendFileSync, readFileSync} from "node:fs";
const delay = Number(process.env.PARAX_FAKE_CLAUDE_DELAY_MS ?? "0");
if (process.env.PARAX_FAKE_CLAUDE_IGNORE_TERM === "true") {
    process.on("SIGTERM", () => {});
}
if (process.env.PARAX_FAKE_CHILD) {
    Bun.spawn([process.env.PARAX_FAKE_CHILD, "-e", \`
        if (process.env.PARAX_FAKE_CHILD_IGNORE_TERM === "true") {
            process.on("SIGTERM", () => console.error("child received TERM"));
        }
        await Bun.write("child.pid", String(process.pid));
        await Bun.sleep(15000);
    \`], {stdout: "inherit", stderr: "inherit"});
}
appendFileSync(process.env.PARAX_FAKE_CLAUDE_LOG!, JSON.stringify({
    pid: process.pid,
    argv: process.argv.slice(2),
    cwd: process.cwd(),
    workerToken: process.env.PARAX_RECOVERY_WORKER_TOKEN ?? null,
    claudeCode: process.env.CLAUDECODE ?? null,
}) + "\\n");
const callCount = readFileSync(process.env.PARAX_FAKE_CLAUDE_LOG!, "utf8")
    .split("\\n")
    .filter(Boolean)
    .length;
if (process.env.PARAX_FAKE_CLAUDE_REFAIL === "true" && callCount === 1) {
    Bun.spawnSync(JSON.parse(process.env.PARAX_FAKE_RECOVERY_HOOK!), {
        windowsVerbatimArguments: process.platform === "win32",
        stdin: Buffer.from(process.env.PARAX_FAKE_FAILURE_PAYLOAD!),
        stdout: "ignore",
        stderr: "ignore",
        env: process.env,
    });
    process.exit(Number(process.env.PARAX_FAKE_CLAUDE_EXIT ?? "1"));
}
if (delay > 0) {
    await Bun.sleep(delay);
}
process.exit(Number(process.env.PARAX_FAKE_CLAUDE_EXIT ?? "0"));
`);
    // 直接启动替身进程，让超时测试检查的进程号与工作进程持有的相同
    if (WINDOWS) {
        fakeClaude = join(fakeBin, "claude.exe");
        await Bun.build({entrypoints: [script], compile: {outfile: fakeClaude}});
    } else {
        fakeClaude = script;
        chmodSync(script, 0o755);
    }
});

afterAll(() => {
    rmSync(fakeBin, {recursive: true, force: true});
});

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-claude-recovery-hook-"));
    project = join(home, "project");
    transcript = join(home, "transcript.jsonl");
    callLog = join(home, "claude-calls.jsonl");
    mkdirSync(project, {recursive: true});
    writeFileSync(transcript, "");
    env = {
        ...process.env,
        HOME: home,
        PARAX_STATE_ROOT: join(home, ".parax"),
        PATH: `${fakeBin}${delimiter}${process.env.PATH ?? ""}`,
        PARAX_CLAUDE_RECOVERY_CLI: fakeClaude,
        PARAX_FAKE_CLAUDE_LOG: callLog,
        PARAX_CLAUDE_RECOVERY_DELAYS_MS: "0,0,0",
    };
    delete env.PARAX_SUPERVISED_JOB_ID;
    delete env.CLAUDE_CODE_REMOTE;
    delete env.PARAX_RECOVERY_WORKER_TOKEN;
    delete env.PARAX_CLAUDE_RECOVERY_RUN_TIMEOUT_MS;
    writeConfig(true);
});

afterEach(() => {
    rmSync(home, {recursive: true, force: true});
});

describe("Claude recovery Hook wiring", () => {
    test("registers one global handler for every recovery lifecycle event", () => {
        const config = JSON.parse(readFileSync(HOOKS_CONFIG, "utf8"));
        for (const event of [
            "UserPromptExpansion",
            "UserPromptSubmit",
            "Stop",
            "StopFailure",
            "SessionEnd",
        ]) {
            expect(config.hooks[event], event).toEqual([{
                hooks: [{type: "command", command: '"${PARAX_ROOT}"/hooks/claude/recovery-hook', timeout: 5}],
            }]);
        }
    });

    test("processes a complete recovery event while stdin stays open", async () => {
        const child = Bun.spawn([process.execPath, `${HOOK}.ts`], {
            env, stdin: "pipe", stdout: "pipe", stderr: "pipe", timeout: 4500,
        });
        const start = Date.now();
        child.stdin.write(JSON.stringify(payload({
            hook_event_name: "UserPromptExpansion", expansion_type: "slash_command",
            command_name: "parax:implement", command_source: "plugin", prompt: "/parax:implement",
        })));
        await child.stdin.flush();
        expect(await child.exited).toBe(0);
        expect(Date.now() - start).toBeGreaterThanOrEqual(1900);
        expect(state()).toMatchObject({skill: "implement", status: "active"});
    });

    test("fails open on empty malformed and unrelated inputs", () => {
        arm();
        const before = state();
        for (const input of ["", "not-json", payload({hook_event_name: "PostToolUse"})]) {
            const result = runHook(input);
            expect(result.status, result.stderr).toBe(0);
            expect(result.stdout).toBe("");
        }
        expect(state()).toEqual(before);
    });
});

describe("Claude recovery Skill lifetime", () => {
    test("arms only plugin-owned parax commands when the setting is enabled", () => {
        arm();
        expect(state()).toMatchObject({skill: "implement", status: "active", failures: 0});

        const foreign = "33333333-3333-4333-8333-333333333333";
        for (const [name, source] of [["other:implement", "plugin"], ["parax:implement", "project"]]) {
            const result = runHook(payload({
                session_id: foreign,
                hook_event_name: "UserPromptExpansion",
                expansion_type: "slash_command",
                command_name: name,
                command_source: source,
                prompt: `/${name}`,
            }));
            expect(result.status, result.stderr).toBe(0);
            expect(existsSync(recoveryPaths(env, foreign).sessionFile!)).toBe(false);
        }
    });

    test("defaults on without a config and fails closed for malformed config", () => {
        rmSync(join(home, ".parax", "parax.db"), {force: true});
        arm();
        expect(state()).toMatchObject({status: "active", failures: 0});
        runHook(payload({
            hook_event_name: "Stop",
            last_assistant_message: "**DONE**",
        }));

        writeFileSync(join(home, ".parax", "parax.db"), "{broken\n");
        arm();
        expect(existsSync(recoveryPaths(env, SESSION_ID).sessionFile!)).toBe(false);
    });

    test("does not write session state while recovery is disabled", () => {
        writeConfig(false);
        arm();
        expect(existsSync(recoveryPaths(env, SESSION_ID).sessionFile!)).toBe(false);
    });

    test("clears completed and unclassified normal stops", () => {
        for (const message of ["**DONE**\nAll requested work passed.", "Ordinary response without a workflow status"]) {
            arm();
            runHook(payload({hook_event_name: "Stop", last_assistant_message: message}));
            expect(existsSync(recoveryPaths(env, SESSION_ID).sessionFile!), message).toBe(false);
        }
    });

    test("keeps blocked workflows paused and rearms them on the next prompt", () => {
        for (const message of [
            "**NEEDS_CONTEXT**\nWaiting for the repository URL.",
            "An earlier attempt ended with **DONE**.\n**NEEDS_CONTEXT**\nWaiting for approval.",
        ]) {
            arm();
            runHook(payload({
                hook_event_name: "Stop",
                last_assistant_message: message,
            }));
            expect(state().status, message).toBe("awaiting-user");
        }

        const result = runHook(payload({
            hook_event_name: "UserPromptSubmit",
            prompt: "Use the existing origin remote.",
        }));
        expect(result.stdout).toBe("");
        expect(state().status).toBe("active");
    });

    test("session end clears idle state without touching unrelated sessions", () => {
        arm();
        const other = "44444444-4444-4444-8444-444444444444";
        arm(other);
        runHook(payload({hook_event_name: "SessionEnd"}));
        expect(existsSync(recoveryPaths(env, SESSION_ID).sessionFile!)).toBe(false);
        expect(readClaudeRecoverySession(other, env)).not.toBeNull();
    });

    test("a new user prompt cancels a worker that is still waiting", async () => {
        arm();
        runHook(
            payload({hook_event_name: "StopFailure", error: "server_error"}),
            {PARAX_CLAUDE_RECOVERY_DELAYS_MS: "2000,2000,2000"},
        );
        await waitFor(
            () => state().status === "waiting" && state().worker !== null,
            "waiting recovery worker",
        );

        const result = runHook(payload({
            hook_event_name: "UserPromptSubmit",
            prompt: "I will continue this session myself.",
        }));
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toBe("");
        expect(existsSync(recoveryPaths(env, SESSION_ID).sessionFile!)).toBe(false);
        expect(calls()).toEqual([]);
    });

    test("a new ParaX command cancels a waiting worker and arms the new Skill", async () => {
        arm();
        runHook(
            payload({hook_event_name: "StopFailure", error: "server_error"}),
            {PARAX_CLAUDE_RECOVERY_DELAYS_MS: "2000,2000,2000"},
        );
        await waitFor(
            () => state().status === "waiting" && state().worker !== null,
            "waiting recovery worker",
        );

        const result = runHook(payload({
            hook_event_name: "UserPromptExpansion",
            expansion_type: "slash_command",
            command_name: "parax:review",
            command_args: "",
            command_source: "plugin",
            prompt: "/parax:review",
        }));
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toBe("");
        expect(state()).toMatchObject({
            skill: "review",
            status: "active",
            failures: 0,
            worker: null,
        });
        expect(calls()).toEqual([]);
    });

    test("new user prompts and ParaX commands are blocked while recovered Claude is running", async () => {
        arm();
        runHook(
            payload({hook_event_name: "StopFailure", error: "server_error"}),
            {PARAX_FAKE_CLAUDE_DELAY_MS: "800"},
        );
        await waitFor(
            () => calls().length === 1 && state().status === "resuming",
            "active recovered Claude process",
        );

        const submitted = runHook(payload({
            hook_event_name: "UserPromptSubmit",
            prompt: "Start another turn.",
        }));
        const submitOutput = JSON.parse(submitted.stdout) as {
            decision?: string;
            reason?: string;
        };
        expect(submitOutput.decision).toBe("block");
        expect(submitOutput.reason).toContain("recovering this Claude session");

        const expanded = runHook(payload({
            hook_event_name: "UserPromptExpansion",
            expansion_type: "slash_command",
            command_name: "parax:review",
            command_args: "",
            command_source: "plugin",
            prompt: "/parax:review",
        }));
        const expansionOutput = JSON.parse(expanded.stdout) as {decision?: string};
        expect(expansionOutput.decision).toBe("block");
        expect(state()).toMatchObject({skill: "implement", status: "resuming"});
        await waitFor(() => state().status === "resumed", "completed recovery worker");
    });

    test.each(["parax.db", "parax.db-wal"])("disabling recovery through %s stops a waiting worker", async (file) => {
        const dbPath = join(env.PARAX_STATE_ROOT!, "parax.db");
        const reader = file === "parax.db-wal" ? new Database(dbPath, {readonly: true}) : null;
        try {
            reader?.run("BEGIN; SELECT * FROM parax_user_configs");
            arm();
            runHook(payload({hook_event_name: "StopFailure", error: "server_error"}), {
                PARAX_CLAUDE_RECOVERY_DELAYS_MS: "2000,2000,2000",
            });
            await waitFor(() => state().status === "waiting" && state().worker !== null, "waiting recovery worker");
            await Bun.sleep(200);
            if (reader) {
                const before = statSync(dbPath).mtimeMs;
                writeConfig(false);
                expect(statSync(`${dbPath}-wal`).size).toBeGreaterThan(0);
                expect(statSync(dbPath).mtimeMs).toBe(before);
            } else {
                const replacement = join(home, "replacement");
                const set = Bun.spawnSync([process.execPath, join(ROOT, "bin/parax-config.ts"), "set", "api_recovery_enabled", "false"],
                    {env: {...env, PARAX_STATE_ROOT: replacement}});
                expect(set.exitCode, set.stderr.toString()).toBe(0);
                renameSync(join(replacement, "parax.db"), dbPath);
            }
            await Bun.sleep(500);
            expect(existsSync(recoveryPaths(env, SESSION_ID).sessionFile!)).toBe(false);
            await Bun.sleep(2_100);
            expect(calls()).toEqual([]);
        } finally {
            reader?.close();
        }
    });

    test("turning recovery off while resuming prevents a delayed failure from starting another attempt", async () => {
        arm();
        runHook(payload({hook_event_name: "StopFailure", error: "server_error"}), {
            PARAX_FAKE_CLAUDE_DELAY_MS: "800",
            PARAX_FAKE_CLAUDE_EXIT: "1",
        });
        await waitFor(() => calls().length === 1 && state().status === "resuming", "first recovery attempt");
        writeConfig(false);
        // 模拟已获准的失败事件在关闭开关后才写回等待状态
        await Bun.sleep(200);
        const current = state();
        expect(current.status).toBe("resuming");
        writeClaudeRecoverySession({...current, status: "waiting", failures: current.failures + 1}, env);
        const lock = recoveryPaths(env, SESSION_ID).lockFile!;
        await waitFor(() => !existsSync(lock), "disabled worker exit");
        expect(calls()).toHaveLength(1);
        expect(existsSync(recoveryPaths(env, SESSION_ID).sessionFile!)).toBe(false);
    });

    test("turning recovery off stops recovered Claude before allowing a prompt", async () => {
        arm();
        runHook(
            payload({hook_event_name: "StopFailure", error: "server_error"}),
            {PARAX_FAKE_CLAUDE_DELAY_MS: "10000"},
        );
        await waitFor(
            () => calls().length === 1 && state().status === "resuming",
            "active recovered Claude process",
        );
        const pid = calls()[0]!.pid as number;
        writeConfig(false);

        const result = runHook(payload({
            hook_event_name: "UserPromptSubmit",
            prompt: "Continue after disabling recovery.",
        }));

        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toBe("");
        expect(existsSync(recoveryPaths(env, SESSION_ID).sessionFile!)).toBe(false);
        expect(isProcessAlive(pid)).toBe(false);
    });
});

describe("Claude recovery failure handling", () => {
    test("supervised failures leave manual recovery to the next unsupervised attempt", async () => {
        env.PARAX_SUPERVISED_JOB_ID = "   ";
        arm();
        const before = state();
        const failure = payload({hook_event_name: "StopFailure", error: "server_error"});
        const result = runHook(failure, {PARAX_SUPERVISED_JOB_ID: "job-123"});
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toBe("");
        expect(state()).toEqual(before);
        expect(existsSync(recoveryPaths(env, SESSION_ID).logFile!)).toBe(false);
        expect(calls()).toEqual([]);

        runHook(failure);
        await waitFor(() => state().status === "resumed", "recovery with a blank job ID");
        expect(calls()).toHaveLength(1);
    });

    test("resumes each explicitly retryable failure with the original session and permission mode", async () => {
        for (const [index, error] of ["rate_limit", "overloaded", "server_error"].entries()) {
            const sessionId = `55555555-5555-4555-8555-55555555555${index}`;
            arm(sessionId, "acceptEdits");
            const result = runHook(payload({
                session_id: sessionId,
                permission_mode: "acceptEdits",
                hook_event_name: "StopFailure",
                error,
                error_details: "temporary provider failure",
                last_assistant_message: "API Error",
            }), {CLAUDECODE: "1"});
            expect(result.status, result.stderr).toBe(0);
        }
        await waitFor(() => calls().length === 3, "three recovery calls");

        for (const [index, call] of calls().entries()) {
            const argv = call.argv as string[];
            expect(argv).toContain("--resume");
            expect(argv[argv.indexOf("--resume") + 1]).toBe(
                `55555555-5555-4555-8555-55555555555${index}`,
            );
            expect(argv).toContain("--permission-mode");
            expect(argv[argv.indexOf("--permission-mode") + 1]).toBe("acceptEdits");
            expect(argv).toContain("--print");
            expect(argv).toContain("--output-format");
            expect(argv[argv.indexOf("--output-format") + 1]).toBe("json");
            expect(call.cwd).toBe(project);
            expect(call.claudeCode).toBeNull();
            expect(typeof call.workerToken).toBe("string");
        }
    });

    test("blocks user takeover while another Hook owns the launch lock", () => {
        arm();
        const paths = recoveryPaths(env, SESSION_ID);
        mkdirSync(paths.workersDir, {recursive: true});
        writeFileSync(paths.lockFile!, JSON.stringify({
            pid: process.pid,
            token: "active-launch-lock-token-123456",
        }));

        runHook(payload({hook_event_name: "StopFailure", error: "server_error"}));
        expect(state()).toMatchObject({status: "waiting", worker: null});
        const supervised = runHook(payload({hook_event_name: "UserPromptSubmit"}), {PARAX_SUPERVISED_JOB_ID: "job-123"});
        expect(supervised.status, supervised.stderr).toBe(0);
        expect(supervised.stdout).toBe("");
        const takeover = runHook(payload({
            hook_event_name: "UserPromptSubmit",
            prompt: "Continue manually.",
        }));
        const output = JSON.parse(takeover.stdout) as {decision?: string; reason?: string};
        expect(output.decision).toBe("block");
        expect(output.reason).toContain("could not safely stop");
        expect(calls()).toEqual([]);
    });

    test("records worker launch failure and releases its launch lock", () => {
        arm();
        rmSync(project, {recursive: true, force: true});

        const result = runHook(payload({
            hook_event_name: "StopFailure",
            error: "server_error",
        }));

        expect(result.status).toBe(0);
        expect(result.stderr).toBe("");
        expect(state()).toMatchObject({
            status: "failed",
            lastError: "worker_start_failed",
            worker: null,
        });
        expect(existsSync(recoveryPaths(env, SESSION_ID).lockFile!)).toBe(false);
        expect(calls()).toEqual([]);
    });

    test.each(["timeout", "timeout after leader exit", "cancel"])("%s clears the resumed Claude process group before releasing ownership", async (action) => {
        const paths = recoveryPaths(env, SESSION_ID);
        const childFile = join(project, "child.pid");
        const ignoreTerm = action !== "timeout";
        arm();
        runHook(payload({hook_event_name: "StopFailure", error: "server_error"}), {
            PARAX_FAKE_CLAUDE_DELAY_MS: "15000",
            PARAX_FAKE_CHILD: process.execPath,
            PARAX_FAKE_CHILD_IGNORE_TERM: String(ignoreTerm),
            PARAX_CLAUDE_RECOVERY_RUN_TIMEOUT_MS: action === "cancel" ? "10000" : "500",
        });
        try {
            await waitFor(() => existsSync(childFile) && Number(readFileSync(childFile, "utf8")) > 0, "Claude descendant");
            const pid = calls()[0]!.pid as number;
            const descendant = Number(readFileSync(childFile, "utf8"));
            expect(isProcessAlive(descendant)).toBe(true);
            if (action === "cancel") {
                expect(cancelClaudeRecovery(SESSION_ID, env)).toEqual({cancelled: true, reason: "worker stopped"});
                expect(existsSync(recoveryPaths(env, SESSION_ID).sessionFile!)).toBe(false);
            } else {
                await waitFor(() => !existsSync(paths.lockFile!), "worker lock release");
                expect(state()).toMatchObject({status: "failed", worker: null});
            }
            expect(existsSync(paths.lockFile!)).toBe(false);
            expect(isProcessAlive(pid)).toBe(false);
            expect(isProcessAlive(descendant)).toBe(false);
            if (!WINDOWS && ignoreTerm) {
                expect(readFileSync(paths.logFile!, "utf8")).toContain("child received TERM");
            }
        } finally {
            const worker = readClaudeRecoverySession(SESSION_ID, env)?.worker;
            if (worker) {
                cancelClaudeRecovery(SESSION_ID, env);
            }
            if (existsSync(childFile)) {
                const pid = Number(readFileSync(childFile, "utf8"));
                if (isProcessAlive(pid)) {
                    process.kill(pid, "SIGKILL");
                    await waitFor(() => !isProcessAlive(pid), "descendant cleanup");
                }
            }
        }
    }, 10000);

    test("terminates a timed-out resumed Claude before clearing worker ownership", async () => {
        arm();
        runHook(
            payload({hook_event_name: "StopFailure", error: "server_error"}),
            {
                PARAX_FAKE_CLAUDE_DELAY_MS: "10000",
                PARAX_FAKE_CLAUDE_IGNORE_TERM: "true",
                PARAX_CLAUDE_RECOVERY_RUN_TIMEOUT_MS: "50",
            },
        );
        await waitFor(() => calls().length === 1, "timed recovery call");
        const pid = calls()[0]!.pid as number;
        await waitFor(
            () => state().status === "failed" && state().worker === null,
            "timed-out recovery cleanup",
        );
        expect(isProcessAlive(pid)).toBe(false);
    });

    test("ignores a delayed duplicate failure after successful recovery", async () => {
        arm();
        const failure = payload({hook_event_name: "StopFailure", error: "server_error"});
        runHook(failure);
        await waitFor(() => state().status === "resumed", "successful recovery");
        expect(calls()).toHaveLength(1);

        runHook(failure);
        await Bun.sleep(100);

        expect(calls()).toHaveLength(1);
        expect(state()).toMatchObject({status: "resumed", failures: 1, worker: null});
    });

    test("records but never resumes permanent or unknown failures", async () => {
        const errors = [
            "authentication_failed",
            "oauth_org_not_allowed",
            "billing_error",
            "invalid_request",
            "model_not_found",
            "max_output_tokens",
            "unknown",
        ];
        for (const [index, error] of errors.entries()) {
            const sessionId = `66666666-6666-4666-8666-66666666666${index}`;
            arm(sessionId);
            runHook(payload({
                session_id: sessionId,
                hook_event_name: "StopFailure",
                error,
            }));
            expect(state(sessionId)).toMatchObject({status: "failed", lastError: error});
        }
        await Bun.sleep(100);
        expect(calls()).toEqual([]);
    });

    test("skips unsafe permission modes remote sessions and missing active state", async () => {
        for (const mode of ["plan", "bypassPermissions"]) {
            const sessionId = mode === "plan"
                ? "77777777-7777-4777-8777-777777777771"
                : "77777777-7777-4777-8777-777777777772";
            arm(sessionId, mode);
            runHook(payload({
                session_id: sessionId,
                permission_mode: mode,
                hook_event_name: "StopFailure",
                error: "server_error",
            }));
            expect(state(sessionId)).toMatchObject({status: "failed", lastError: "unsafe_permission_mode"});
        }

        const remote = "77777777-7777-4777-8777-777777777773";
        arm(remote);
        runHook(payload({
            session_id: remote,
            hook_event_name: "StopFailure",
            error: "server_error",
        }), {CLAUDE_CODE_REMOTE: "true"});
        expect(state(remote)).toMatchObject({status: "failed", lastError: "remote_session"});

        const missing = "77777777-7777-4777-8777-777777777774";
        runHook(payload({
            session_id: missing,
            hook_event_name: "StopFailure",
            error: "server_error",
        }));
        await Bun.sleep(100);
        expect(existsSync(recoveryPaths(env, missing).sessionFile!)).toBe(false);
        expect(calls()).toEqual([]);
    });

    test("allows only one worker for duplicate StopFailure events", async () => {
        arm();
        const failure = payload({hook_event_name: "StopFailure", error: "server_error"});
        runHook(failure, {PARAX_FAKE_CLAUDE_DELAY_MS: "400"});
        runHook(failure, {PARAX_FAKE_CLAUDE_DELAY_MS: "400"});

        const lock = recoveryPaths(env, SESSION_ID).lockFile!;
        await waitFor(() => state().status === "resumed" && !existsSync(lock), "recovery completion and lock release");
        expect(calls()).toHaveLength(1);
    });

    test("a terminal StopFailure survives a successful CLI exit and releases the worker lock", async () => {
        arm();
        const token = "terminal-worker-token";
        const lock = recoveryPaths(env, SESSION_ID).lockFile!;
        const worker = Bun.spawn([process.execPath, join(ROOT, "bin/parax-recovery.ts"), "worker",
            SESSION_ID, token, CLAUDE_RECOVERY_WORKER_MARKER], {env: {
            ...env,
            PARAX_FAKE_CLAUDE_REFAIL: "true",
            PARAX_FAKE_CLAUDE_EXIT: "0",
            PARAX_FAKE_RECOVERY_HOOK: JSON.stringify(HOOK_COMMAND),
            PARAX_FAKE_FAILURE_PAYLOAD: JSON.stringify(payload({hook_event_name: "StopFailure", error: "invalid_request"})),
        }});
        const startedAt = new Date().toISOString();
        writeFileSync(lock, JSON.stringify({pid: worker.pid, token}));
        writeClaudeRecoverySession({...state(), status: "waiting", failures: 1, lastError: "server_error",
            updatedAt: startedAt, worker: {pid: worker.pid, token, startedAt}}, env);
        const code = await worker.exited;
        expect(state()).toMatchObject({status: "failed", lastError: "invalid_request", worker: null});
        expect(code).toBe(1);
        expect(existsSync(lock)).toBe(false);
    });

    test("reuses the owned worker when the recovered turn fails again", async () => {
        arm();
        const failure = payload({hook_event_name: "StopFailure", error: "server_error"});
        runHook(failure, {
            PARAX_FAKE_CLAUDE_REFAIL: "true",
            PARAX_FAKE_RECOVERY_HOOK: JSON.stringify(HOOK_COMMAND),
            PARAX_FAKE_FAILURE_PAYLOAD: JSON.stringify(failure),
        });

        await waitFor(() => calls().length === 2, "second recovery attempt");
        await waitFor(() => state().status === "resumed", "recovered retry chain");
        expect(state()).toMatchObject({failures: 2, lastError: "server_error", worker: null});
        const [first, second] = calls();
        expect(first!.workerToken).toMatch(/\S/);
        expect(second!.workerToken).toBe(first!.workerToken);
    });

    test("stops scheduling after three failed recovery catches", async () => {
        arm();
        writeClaudeRecoverySession({...state(), failures: 3, status: "active"}, env);
        runHook(payload({hook_event_name: "StopFailure", error: "server_error"}));
        await Bun.sleep(100);
        expect(calls()).toEqual([]);
        expect(state()).toMatchObject({status: "failed", failures: 3, lastError: "server_error", worker: null});
    });
});
