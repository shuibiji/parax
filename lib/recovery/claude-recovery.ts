/**
 * @fileoverview 管理 Claude API 中断恢复的会话状态、进程锁和恢复执行
 */

import {execFileSync, spawn} from "node:child_process";
import {randomBytes} from "node:crypto";
import {
    chmodSync,
    closeSync,
    existsSync,
    type FSWatcher,
    mkdirSync,
    openSync,
    readFileSync,
    readdirSync,
    rmSync,
    statSync,
    watch,
    writeFileSync,
} from "node:fs";
import {basename, isAbsolute, join, resolve} from "node:path";

import {isApiRecoveryEnabled, isSupervisedSession, MAX_RECOVERY_FAILURES, RECOVERY_PROMPT, recoveryDelayMs} from "./recovery.ts";
import {stripClaudeParentEnv} from "../agents/claude.ts";
import {paraxDbPath} from "../db";
import {isCanonicalIsoTimestamp} from "../db/records.ts";
import {writeFileAtomic} from "../file-write.ts";
import {paraxStateRoot} from "../config/settings.ts";
import {isProcessAlive, processCommand, processOrGroupAlive, terminateProcessGroup} from "../platform/process.ts";

// 恢复状态格式版本
const RECOVERY_VERSION = 1 as const;
// 启动锁在无有效所有者时的回收宽限
const LOCK_GRACE_MS = 5_000;
// 恢复子进程的运行上限
const DEFAULT_RUN_TIMEOUT_MS = 30 * 60 * 1_000;
// 恢复子进程超时后的强制终止宽限
const CHILD_TERMINATION_GRACE_MS = 2_000;
// 恢复进程命令行身份标记
export const CLAUDE_RECOVERY_WORKER_MARKER = "parax-claude-recovery-worker";
// 合法会话编号
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
// 恢复进程令牌格式
const WORKER_TOKEN = /^[A-Za-z0-9_-]{16,128}$/;
// 合法 Skill 名称
const SKILL_NAME = /^[a-z][a-z0-9-]{0,63}$/;
// 恢复状态闭集
const RECOVERY_STATUSES = [
    "active",
    "awaiting-user",
    "waiting",
    "resuming",
    "resumed",
    "failed",
] as const;
// 可自动恢复的 Claude 错误
const RETRYABLE_ERRORS = new Set(["rate_limit", "overloaded", "server_error"]);
// 无需提升权限即可尝试恢复的模式
const SAFE_PERMISSION_MODES = new Set(["default", "acceptEdits", "dontAsk"]);

/**
 * Claude 恢复状态
 */
type ClaudeRecoveryStatus = (typeof RECOVERY_STATUSES)[number];

/**
 * Claude 恢复进程状态
 */
interface ClaudeRecoveryWorker {
    pid: number;
    token: string;
    startedAt: string;
}

/**
 * 单个 Claude 会话的恢复状态
 */
export interface ClaudeRecoverySession {
    version: 1;
    sessionId: string;
    skill: string;
    cwd: string;
    transcriptPath: string;
    permissionMode: string;
    status: ClaudeRecoveryStatus;
    failures: number;
    lastError: string | null;
    updatedAt: string;
    worker: ClaudeRecoveryWorker | null;
}

/**
 * Claude Hook 输入字段
 */
export interface ClaudeRecoveryHookInput {
    session_id?: unknown;
    transcript_path?: unknown;
    cwd?: unknown;
    permission_mode?: unknown;
    hook_event_name?: unknown;
    expansion_type?: unknown;
    command_name?: unknown;
    command_source?: unknown;
    prompt?: unknown;
    error?: unknown;
    last_assistant_message?: unknown;
}

/**
 * Hook 处理结果
 */
interface ClaudeRecoveryHookResult {
    action: string;
    output?: Record<string, unknown>;
}

/**
 * 恢复状态路径
 */
interface ClaudeRecoveryPaths {
    root: string;
    sessionsDir: string;
    workersDir: string;
    logsDir: string;
    sessionFile?: string;
    lockFile?: string;
    logFile?: string;
}

/**
 * 恢复状态检查结果
 */
interface ClaudeRecoveryInspection {
    sessions: number;
    waiting: number;
    resuming: number;
    stale: number;
    malformed: number;
    records: ClaudeRecoveryRecord[];
}

/**
 * 可公开展示的恢复会话摘要
 */
interface ClaudeRecoveryRecord {
    sessionId: string;
    skill: string;
    status: ClaudeRecoveryStatus;
    failures: number;
    lastError: string | null;
    workerPid: number | null;
}

/**
 * 恢复进程停止结果
 */
interface ClaudeRecoveryStopSummary {
    stopped: number;
    refused: number;
    stale: number;
}

/**
 * 恢复进程启动结果
 */
type WorkerSpawnResult = "spawned" | "busy" | "failed";

/**
 * 将未知值收窄为普通对象
 * @param value 待检查值
 * @returns 普通对象或空值
 */
function record(value: unknown): Record<string, unknown> | null {
    return typeof value === "object" && value !== null && !Array.isArray(value)
        ? value as Record<string, unknown>
        : null;
}

/**
 * 判断值是否是正整数
 * @param value 待检查值
 * @returns 是否为正整数
 */
function positiveInteger(value: unknown): value is number {
    return Number.isInteger(value) && (value as number) > 0;
}

/**
 * 判断恢复进程字段是否合法
 * @param value 待检查值
 * @param updatedAt 会话最后更新时间
 * @returns 是否为有效进程状态
 */
function validWorker(
    value: unknown,
    updatedAt: string,
): value is ClaudeRecoveryWorker | null {
    if (value === null) {
        return true;
    }
    const worker = record(value);
    if (!worker) {
        return false;
    }
    const keys = Object.keys(worker).sort();
    const expected = ["pid", "token", "startedAt"].sort();
    return keys.length === expected.length
        && expected.every((key, index) => keys[index] === key)
        && positiveInteger(worker.pid)
        && typeof worker.token === "string"
        && WORKER_TOKEN.test(worker.token)
        && isCanonicalIsoTimestamp(worker.startedAt)
        && worker.startedAt <= updatedAt;
}

/**
 * 判断恢复会话字段是否合法
 * @param value 待检查值
 * @returns 是否为有效会话状态
 */
function validSession(value: unknown): value is ClaudeRecoverySession {
    const state = record(value);
    if (!state) {
        return false;
    }
    const keys = Object.keys(state).sort();
    const expected = [
        "cwd",
        "failures",
        "lastError",
        "permissionMode",
        "sessionId",
        "skill",
        "status",
        "transcriptPath",
        "updatedAt",
        "version",
        "worker",
    ].sort();
    return keys.length === expected.length
        && expected.every((key, index) => keys[index] === key)
        && state.version === RECOVERY_VERSION
        && typeof state.sessionId === "string"
        && SESSION_ID.test(state.sessionId)
        && typeof state.skill === "string"
        && SKILL_NAME.test(state.skill)
        && typeof state.cwd === "string"
        && isAbsolute(state.cwd)
        && typeof state.transcriptPath === "string"
        && isAbsolute(state.transcriptPath)
        && typeof state.permissionMode === "string"
        && (RECOVERY_STATUSES as readonly unknown[]).includes(state.status)
        && Number.isInteger(state.failures)
        && (state.failures as number) >= 0
        && (state.failures as number) <= MAX_RECOVERY_FAILURES
        && (state.lastError === null || typeof state.lastError === "string")
        && isCanonicalIsoTimestamp(state.updatedAt)
        && validWorker(state.worker, state.updatedAt)
        && (
            state.status === "resuming"
                ? state.worker !== null
                : !["active", "awaiting-user", "resumed"].includes(
                    state.status as string,
                ) || state.worker === null
        );
}

/**
 * 返回当前 ISO 时间
 * @returns 当前时间
 */
function nowIso(): string {
    return new Date().toISOString();
}

/**
 * 判断 Claude 错误是否允许自动恢复
 * @param value Claude 错误类型
 * @returns 是否允许恢复
 */
export function isRetryableClaudeRecoveryError(value: unknown): value is string {
    return typeof value === "string" && RETRYABLE_ERRORS.has(value);
}

/**
 * 判断 Claude 权限模式是否允许无人值守尝试
 * @param value 权限模式
 * @returns 是否允许尝试
 */
export function isSafeClaudeRecoveryPermission(value: unknown): value is string {
    return typeof value === "string" && SAFE_PERMISSION_MODES.has(value);
}

/**
 * 返回 Claude 恢复状态路径
 * @param env 路径环境变量
 * @param sessionId 可选会话编号
 * @returns 恢复目录和会话路径
 */
export function recoveryPaths(
    env: Readonly<NodeJS.ProcessEnv> = process.env,
    sessionId?: string,
): ClaudeRecoveryPaths {
    if (sessionId !== undefined && !SESSION_ID.test(sessionId)) {
        throw new Error("Invalid Claude session id");
    }
    const root = join(paraxStateRoot(env), "claude-recovery");
    const sessionsDir = join(root, "sessions");
    const workersDir = join(root, "workers");
    const logsDir = join(root, "logs");
    if (sessionId === undefined) {
        return {root, sessionsDir, workersDir, logsDir};
    }
    return {
        root,
        sessionsDir,
        workersDir,
        logsDir,
        sessionFile: join(sessionsDir, `${sessionId}.json`),
        lockFile: join(workersDir, `${sessionId}.lock`),
        logFile: join(logsDir, `${sessionId}.log`),
    };
}

/**
 * 创建私有恢复目录
 * @param paths 恢复路径
 */
function ensureRecoveryDirectories(paths: ClaudeRecoveryPaths): void {
    for (const path of [paths.root, paths.sessionsDir, paths.workersDir, paths.logsDir]) {
        mkdirSync(path, {recursive: true, mode: 0o700});
        chmodSync(path, 0o700);
    }
}

/**
 * 原子写入私有会话状态
 * @param path 会话状态文件
 * @param state 恢复会话状态
 */
function writeSessionFile(path: string, state: ClaudeRecoverySession): void {
    writeFileAtomic(path, `${JSON.stringify(state, null, 2)}\n`);
    chmodSync(path, 0o600);
}

/**
 * 写入并校验 Claude 恢复会话
 * @param state 恢复会话状态
 * @param env 路径环境变量
 */
export function writeClaudeRecoverySession(
    state: ClaudeRecoverySession,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): void {
    if (!validSession(state)) {
        throw new Error("Invalid Claude recovery state");
    }
    const paths = recoveryPaths(env, state.sessionId);
    ensureRecoveryDirectories(paths);
    writeSessionFile(paths.sessionFile!, state);
}

/**
 * 读取 Claude 恢复会话
 * @param sessionId Claude 会话编号
 * @param env 路径环境变量
 * @returns 有效会话状态或空值
 */
export function readClaudeRecoverySession(
    sessionId: string,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): ClaudeRecoverySession | null {
    const path = recoveryPaths(env, sessionId).sessionFile!;
    try {
        const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
        return validSession(parsed) && parsed.sessionId === sessionId
            ? parsed
            : null;
    } catch {
        return null;
    }
}

/**
 * 删除单个 Claude 恢复会话
 * @param sessionId Claude 会话编号
 * @param env 路径环境变量
 */
function removeClaudeRecoverySession(
    sessionId: string,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): void {
    rmSync(recoveryPaths(env, sessionId).sessionFile!, {force: true});
}

/**
 * 核对恢复进程身份
 * @param state 恢复会话状态
 * @returns 进程是否仍由 ParaX 管理
 */
function ownsWorker(state: ClaudeRecoverySession): boolean {
    const worker = state.worker;
    if (!worker || !isProcessAlive(worker.pid)) {
        return false;
    }
    const command = processCommand(worker.pid, false, execFileSync);
    return command.includes(CLAUDE_RECOVERY_WORKER_MARKER)
        && command.includes(state.sessionId)
        && command.includes(worker.token);
}

/**
 * 读取启动锁内容
 * @param lockFile 启动锁文件
 * @returns 启动锁记录或空值
 */
function readLaunchLock(lockFile: string): {pid: number; token: string} | null {
    try {
        const value = JSON.parse(readFileSync(lockFile, "utf8")) as unknown;
        const lock = record(value);
        if (!lock) {
            return null;
        }
        const keys = Object.keys(lock).sort();
        if (keys.length !== 2 || keys[0] !== "pid" || keys[1] !== "token") {
            return null;
        }
        return positiveInteger(lock.pid)
            && typeof lock.token === "string"
            && WORKER_TOKEN.test(lock.token)
            ? {pid: lock.pid, token: lock.token}
            : null;
    } catch {
        return null;
    }
}

/**
 * 判断启动锁是否仍由存活进程持有或处于创建宽限期
 * @param lockFile 启动锁文件
 * @returns 启动是否仍在进行
 */
function launchLockActive(lockFile: string): boolean {
    const lock = readLaunchLock(lockFile);
    if (!lock) {
        return false;
    }
    if (isProcessAlive(lock.pid)) {
        return true;
    }
    try {
        return Date.now() - statSync(lockFile).mtimeMs < LOCK_GRACE_MS;
    } catch {
        return false;
    }
}

/**
 * 删除仍由指定令牌持有的启动锁
 * @param lockFile 启动锁文件
 * @param token 预期令牌
 */
function releaseLaunchLock(lockFile: string, token: string): void {
    if (readLaunchLock(lockFile)?.token !== token) {
        return;
    }
    rmSync(lockFile, {force: true});
}

/**
 * 获取会话恢复启动锁
 * @param lockFile 启动锁文件
 * @returns 新令牌或空值
 */
function claimLaunchLock(lockFile: string): string | null {
    mkdirSync(resolve(lockFile, ".."), {recursive: true, mode: 0o700});
    for (let attempt = 0; attempt < 2; attempt++) {
        const token = randomBytes(18).toString("base64url");
        try {
            const descriptor = openSync(lockFile, "wx", 0o600);
            try {
                writeFileSync(
                    descriptor,
                    `${JSON.stringify({pid: process.pid, token})}\n`,
                    "utf8",
                );
            } finally {
                closeSync(descriptor);
            }
            return token;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
                throw error;
            }
            if (launchLockActive(lockFile)) {
                return null;
            }
            rmSync(lockFile, {force: true});
        }
    }
    return null;
}

/**
 * 更新启动锁中的恢复进程编号
 * @param lockFile 启动锁文件
 * @param token 锁令牌
 * @param pid 恢复进程编号
 */
function transferLaunchLock(lockFile: string, token: string, pid: number): void {
    if (readLaunchLock(lockFile)?.token !== token) {
        throw new Error("Claude recovery launch lock changed during spawn");
    }
    writeFileAtomic(lockFile, `${JSON.stringify({pid, token})}\n`);
    chmodSync(lockFile, 0o600);
}

/**
 * 从命令名提取 ParaX Skill 名称
 * @param input Hook 输入
 * @returns Skill 名称或空值
 */
function paraxSkill(input: ClaudeRecoveryHookInput): string | null {
    if (
        input.expansion_type !== "slash_command"
        || input.command_source !== "plugin"
        || typeof input.command_name !== "string"
    ) {
        return null;
    }
    const name = input.command_name.startsWith("parax:")
        ? input.command_name.slice("parax:".length)
        : null;
    if (!name || !SKILL_NAME.test(name)) {
        return null;
    }
    if (typeof input.prompt === "string" && !input.prompt.startsWith(`/parax:${name}`)) {
        return null;
    }
    return name;
}

/**
 * 从 Hook 输入读取有效公共字段
 * @param input Hook 输入
 * @returns 公共字段或空值
 */
function commonInput(input: ClaudeRecoveryHookInput): {
    sessionId: string;
    cwd: string;
    transcriptPath: string;
    permissionMode: string;
} | null {
    if (
        typeof input.session_id !== "string"
        || !SESSION_ID.test(input.session_id)
        || typeof input.cwd !== "string"
        || !isAbsolute(input.cwd)
        || typeof input.transcript_path !== "string"
        || !isAbsolute(input.transcript_path)
        || typeof input.permission_mode !== "string"
    ) {
        return null;
    }
    return {
        sessionId: input.session_id,
        cwd: resolve(input.cwd),
        transcriptPath: resolve(input.transcript_path),
        permissionMode: input.permission_mode,
    };
}

/**
 * 判断正常停止信息中的终态
 * @param message 最后一条助手消息
 * @returns 完成等待或未知
 */
function stopDisposition(message: unknown): "complete" | "awaiting" | "unknown" {
    if (typeof message !== "string") {
        return "unknown";
    }
    const matches = [...message.matchAll(
        /\*\*(DONE|DONE_WITH_CONCERNS|BLOCKED|NEEDS_CONTEXT)\*\*|^STATUS:\s*(DONE|DONE_WITH_CONCERNS|BLOCKED|NEEDS_CONTEXT)\b/gm,
    )];
    const last = matches.at(-1);
    const status = last?.[1] ?? last?.[2];
    if (status === "DONE" || status === "DONE_WITH_CONCERNS") {
        return "complete";
    }
    if (status === "BLOCKED" || status === "NEEDS_CONTEXT") {
        return "awaiting";
    }
    return "unknown";
}

/**
 * 把会话标记为不可自动恢复
 * @param state 当前会话状态
 * @param error 错误类型
 * @param env 路径环境变量
 * @returns Hook 处理结果
 */
function markFailed(
    state: ClaudeRecoverySession,
    error: string,
    env: Readonly<NodeJS.ProcessEnv>,
): ClaudeRecoveryHookResult {
    writeClaudeRecoverySession({
        ...state,
        status: "failed",
        lastError: error,
        updatedAt: nowIso(),
        worker: ownsWorker(state) ? state.worker : null,
    }, env);
    return {action: `skipped:${error}`};
}

/**
 * 启动单个会话的恢复进程
 * @param state 待恢复会话状态
 * @param env 恢复进程环境
 * @returns 是否成功启动
 */
function spawnRecoveryWorker(
    state: ClaudeRecoverySession,
    env: Readonly<NodeJS.ProcessEnv>,
): WorkerSpawnResult {
    const paths = recoveryPaths(env, state.sessionId);
    ensureRecoveryDirectories(paths);
    const token = claimLaunchLock(paths.lockFile!);
    if (!token) {
        return "busy";
    }
    let descriptor: number | null = null;
    let childPid: number | null = null;
    let spawned = false;
    const workerEntry = join(import.meta.dirname, "..", "..", "bin", "parax-recovery.ts");
    try {
        descriptor = openSync(paths.logFile!, "a", 0o600);
        chmodSync(paths.logFile!, 0o600);
        const child = spawn(
            process.execPath,
            [workerEntry, "worker", state.sessionId, token, CLAUDE_RECOVERY_WORKER_MARKER],
            {
                cwd: state.cwd,
                env: {
                    ...env,
                    PARAX_RECOVERY_WORKER_TOKEN: token,
                },
                detached: true,
                stdio: ["ignore", descriptor, descriptor],
            },
        );
        if (!positiveInteger(child.pid)) {
            child.once("error", () => {
                // 启动错误由当前函数写入恢复状态
            });
            return "failed";
        }
        childPid = child.pid;
        transferLaunchLock(paths.lockFile!, token, childPid);
        writeClaudeRecoverySession({
            ...state,
            worker: {pid: childPid, token, startedAt: nowIso()},
            updatedAt: nowIso(),
        }, env);
        child.unref();
        spawned = true;
        return "spawned";
    } catch {
        if (childPid !== null) {
            terminateProcessGroup(childPid);
        }
        return "failed";
    } finally {
        try {
            if (!spawned) {
                releaseLaunchLock(paths.lockFile!, token);
            }
        } finally {
            if (descriptor !== null) {
                closeSync(descriptor);
            }
        }
    }
}

/**
 * 关闭恢复功能时安全停止当前会话的恢复进程
 * @param sessionId Claude 会话编号
 * @param env 路径和运行环境
 * @returns Hook 处理结果
 */
function disableRecoverySession(
    sessionId: string,
    env: Readonly<NodeJS.ProcessEnv>,
): ClaudeRecoveryHookResult {
    const state = readClaudeRecoverySession(sessionId, env);
    if (!state) {
        return {action: "disabled"};
    }
    const cancelled = cancelClaudeRecovery(sessionId, env);
    if (cancelled.cancelled) {
        return {action: "disabled"};
    }
    return {
        action: "blocked-disable-failure",
        output: {
            decision: "block",
            reason: "ParaX recovery is disabled, but its running process could not be stopped safely. "
                + "Check `parax recovery status` before retrying this message.",
        },
    };
}

/**
 * 处理 UserPromptExpansion 事件
 * @param input Hook 输入
 * @param env 路径环境变量
 * @returns Hook 处理结果
 */
function handleExpansion(
    input: ClaudeRecoveryHookInput,
    env: Readonly<NodeJS.ProcessEnv>,
): ClaudeRecoveryHookResult {
    const common = commonInput(input);
    if (!isApiRecoveryEnabled(env)) {
        return common
            ? disableRecoverySession(common.sessionId, env)
            : {action: "disabled"};
    }
    const skill = paraxSkill(input);
    if (!common || !skill || !existsSync(common.cwd)) {
        return {action: "ignored-expansion"};
    }
    const existing = readClaudeRecoverySession(common.sessionId, env);
    if (existing) {
        const takeover = handleUserPrompt(existing, env);
        if (takeover.output || takeover.action === "worker-prompt") {
            return takeover;
        }
    }
    writeClaudeRecoverySession({
        version: RECOVERY_VERSION,
        sessionId: common.sessionId,
        skill,
        cwd: common.cwd,
        transcriptPath: common.transcriptPath,
        permissionMode: common.permissionMode,
        status: "active",
        failures: 0,
        lastError: null,
        updatedAt: nowIso(),
        worker: null,
    }, env);
    return {action: "armed"};
}

/**
 * 处理正常停止事件
 * @param state 当前会话状态
 * @param input Hook 输入
 * @param env 路径环境变量
 * @returns Hook 处理结果
 */
function handleStop(
    state: ClaudeRecoverySession,
    input: ClaudeRecoveryHookInput,
    env: Readonly<NodeJS.ProcessEnv>,
): ClaudeRecoveryHookResult {
    const disposition = stopDisposition(input.last_assistant_message);
    if (disposition === "awaiting") {
        writeClaudeRecoverySession({
            ...state,
            status: "awaiting-user",
            updatedAt: nowIso(),
            worker: null,
        }, env);
        return {action: "awaiting-user"};
    }
    removeClaudeRecoverySession(state.sessionId, env);
    return {action: disposition === "complete" ? "completed" : "stopped"};
}

/**
 * 处理用户接管事件
 * @param state 当前会话状态
 * @param env 路径环境变量
 * @returns Hook 处理结果
 */
function handleUserPrompt(
    state: ClaudeRecoverySession,
    env: Readonly<NodeJS.ProcessEnv>,
): ClaudeRecoveryHookResult {
    if (
        state.worker
        && env.PARAX_RECOVERY_WORKER_TOKEN === state.worker.token
    ) {
        return {action: "worker-prompt"};
    }
    if (state.status === "resuming" && ownsWorker(state)) {
        return {
            action: "blocked-concurrent-prompt",
            output: {
                decision: "block",
                reason: "ParaX is recovering this Claude session. Wait for recovery to finish or "
                    + "run `parax recovery cancel <session-id>`, then submit the message again.",
            },
        };
    }
    if (state.status === "waiting") {
        const result = cancelClaudeRecovery(state.sessionId, env);
        if (!result.cancelled) {
            return {
                action: "blocked-cancel-failure",
                output: {
                    decision: "block",
                    reason: "ParaX could not safely stop the pending recovery process. "
                        + "Check `parax recovery status` before retrying this message.",
                },
            };
        }
        return {action: "user-takeover"};
    }
    if (state.status === "awaiting-user" || state.status === "active") {
        writeClaudeRecoverySession({
            ...state,
            status: "active",
            updatedAt: nowIso(),
        }, env);
        return {action: "continued"};
    }
    removeClaudeRecoverySession(state.sessionId, env);
    return {action: "user-takeover"};
}

/**
 * 处理 API 失败事件
 * @param state 当前会话状态
 * @param input Hook 输入
 * @param env 路径环境变量
 * @returns Hook 处理结果
 */
function handleFailure(
    state: ClaudeRecoverySession,
    input: ClaudeRecoveryHookInput,
    env: Readonly<NodeJS.ProcessEnv>,
): ClaudeRecoveryHookResult {
    const error = typeof input.error === "string" ? input.error : "unknown";
    const common = commonInput(input);
    if (!common || common.cwd !== state.cwd || common.transcriptPath !== state.transcriptPath) {
        return markFailed(state, "session_mismatch", env);
    }
    if (!isRetryableClaudeRecoveryError(error)) {
        return markFailed(state, error, env);
    }
    if (!isSafeClaudeRecoveryPermission(common.permissionMode)
        || common.permissionMode !== state.permissionMode) {
        return markFailed(state, "unsafe_permission_mode", env);
    }
    if (env.CLAUDE_CODE_REMOTE === "true") {
        return markFailed(state, "remote_session", env);
    }
    if (state.status === "awaiting-user") {
        return markFailed(state, "awaiting_user", env);
    }
    if (state.status === "resumed" || state.status === "failed") {
        return {action: "ignored-terminal-state"};
    }
    const workerOwned = ownsWorker(state);
    if (
        state.worker
        && workerOwned
        && env.PARAX_RECOVERY_WORKER_TOKEN !== state.worker.token
    ) {
        return {action: "worker-already-running"};
    }
    if (state.status === "waiting") {
        return workerOwned || launchLockActive(recoveryPaths(env, state.sessionId).lockFile!)
            ? {action: "worker-already-running"}
            : markFailed(state, "stale_worker", env);
    }
    if (state.status === "resuming" && !workerOwned) {
        return markFailed(state, "stale_worker", env);
    }
    if (state.failures >= MAX_RECOVERY_FAILURES) {
        return markFailed(state, error, env);
    }

    const pending: ClaudeRecoverySession = {
        ...state,
        status: "waiting",
        failures: state.failures + 1,
        lastError: error,
        updatedAt: nowIso(),
        worker: workerOwned ? state.worker : null,
    };
    writeClaudeRecoverySession(pending, env);
    if (pending.worker) {
        return {action: "worker-already-running"};
    }
    const spawned = spawnRecoveryWorker(pending, env);
    if (spawned === "spawned") {
        return {action: "scheduled"};
    }
    if (spawned === "busy") {
        return {action: "worker-already-running"};
    }
    return markFailed(pending, "worker_start_failed", env);
}

/**
 * 处理 Claude 恢复 Hook 事件
 * @param input Hook 输入
 * @param env 路径和运行环境
 * @returns Hook 处理结果
 */
export function handleClaudeRecoveryHook(
    input: ClaudeRecoveryHookInput,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): ClaudeRecoveryHookResult {
    if (isSupervisedSession(env)) {
        return {action: "supervised-handoff"};
    }
    const event = typeof input.hook_event_name === "string" ? input.hook_event_name : "";
    if (event === "UserPromptExpansion") {
        return handleExpansion(input, env);
    }
    const sessionId = typeof input.session_id === "string" && SESSION_ID.test(input.session_id)
        ? input.session_id
        : null;
    if (!sessionId) {
        return {action: "ignored"};
    }
    const state = readClaudeRecoverySession(sessionId, env);
    if (!state) {
        return {action: "ignored"};
    }
    if (!isApiRecoveryEnabled(env)) {
        return disableRecoverySession(sessionId, env);
    }
    switch (event) {
        case "UserPromptSubmit":
            return handleUserPrompt(state, env);
        case "Stop":
            return handleStop(state, input, env);
        case "StopFailure":
            return handleFailure(state, input, env);
        case "SessionEnd":
            if (state.status !== "waiting" && state.status !== "resuming") {
                removeClaudeRecoverySession(sessionId, env);
            }
            return {action: "session-ended"};
        default:
            return {action: "ignored"};
    }
}

/**
 * 等待恢复时间并允许用户接管
 * @param sessionId Claude 会话编号
 * @param token 恢复进程令牌
 * @param delayMs 等待毫秒数
 * @param env 运行环境
 * @returns 等待结束时是否仍由当前进程持有
 */
async function waitForRecovery(
    sessionId: string,
    token: string,
    delayMs: number,
    env: Readonly<NodeJS.ProcessEnv>,
): Promise<boolean> {
    const deadline = Date.now() + delayMs;
    while (Date.now() < deadline) {
        const state = readClaudeRecoverySession(sessionId, env);
        if (!state?.worker || state.worker.token !== token || state.status !== "waiting") {
            return false;
        }
        await Bun.sleep(Math.min(250, Math.max(1, deadline - Date.now())));
    }
    return true;
}

/**
 * 在 Windows 上终止指定进程及其子树
 * @param pid 进程树的根进程号
 */
function killWindowsTree(pid: number): boolean {
    try {
        execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], {stdio: "ignore"});
        return true;
    } catch {
        return false;
    }
}

/**
 * 停止本次恢复命令，组长先退出时继续等待同组成员
 * @param child Claude 子进程
 */
async function stopRecoveryChild(child: ReturnType<typeof spawn>): Promise<void> {
    const pid = child.pid!;
    if (process.platform === "win32") {
        if (isProcessAlive(pid)) {
            if (killWindowsTree(pid)) {
                console.error(`Recovery timeout: terminated Claude process tree ${pid}`);
            } else {
                console.error(`Recovery timeout: taskkill failed for tree ${pid}, stopping only Claude`);
                terminateProcessGroup(pid, "SIGKILL", child);
            }
        }
        return;
    }
    terminateProcessGroup(pid, "SIGTERM", child);
    const deadline = Date.now() + CHILD_TERMINATION_GRACE_MS;
    while (Date.now() < deadline) {
        if (!processOrGroupAlive(pid, pid)) {
            return;
        }
        await Bun.sleep(25);
    }
    if (processOrGroupAlive(pid, pid)) {
        terminateProcessGroup(pid, "SIGKILL", child);
        while (processOrGroupAlive(pid, pid)) {
            await Bun.sleep(25);
        }
    }
}

/**
 * 等待恢复命令退出，超时和取消共用一次进程组清理
 * @param child Claude 子进程
 * @param timeoutMs 运行上限
 */
async function waitForChild(
    child: ReturnType<typeof spawn>,
    timeoutMs: number,
): Promise<number | null | "cancelled"> {
    const exited = new Promise<number | null>(resolveExit => {
        child.once("error", () => resolveExit(null));
        child.once("exit", resolveExit);
    });
    const stop = Promise.withResolvers<void>();
    let cancelled = false;
    /**
     * 记住取消请求，阻止清理后再次恢复
     */
    function cancel() {
        cancelled = true;
        stop.resolve();
    }
    process.on("SIGTERM", cancel);
    const timeout = setTimeout(stop.resolve, timeoutMs);
    try {
        const code = await Promise.race([exited, stop.promise]);
        if (code !== undefined) {
            return code;
        }
        await stopRecoveryChild(child);
        await exited;
        return cancelled ? "cancelled" : null;
    } finally {
        clearTimeout(timeout);
        process.off("SIGTERM", cancel);
    }
}

/**
 * 读取恢复子进程运行上限
 * @param env 运行环境
 * @returns 运行上限毫秒数
 */
function runTimeoutMs(env: Readonly<NodeJS.ProcessEnv>): number {
    const value = Number.parseInt(env.PARAX_CLAUDE_RECOVERY_RUN_TIMEOUT_MS ?? "", 10);
    return Number.isInteger(value) && value > 0 ? value : DEFAULT_RUN_TIMEOUT_MS;
}

/**
 * 等待父 Hook 写入恢复进程状态
 * @param sessionId Claude 会话编号
 * @param token 恢复进程令牌
 * @param env 运行环境
 * @returns 当前进程是否取得会话所有权
 */
async function waitForWorkerOwnership(
    sessionId: string,
    token: string,
    env: Readonly<NodeJS.ProcessEnv>,
): Promise<boolean> {
    const deadline = Date.now() + 2_000;
    while (Date.now() < deadline) {
        const state = readClaudeRecoverySession(sessionId, env);
        if (state?.worker?.token === token && state.worker.pid === process.pid) {
            return true;
        }
        await Bun.sleep(25);
    }
    return false;
}

/**
 * 清理当前恢复进程持有的状态和锁
 * @param sessionId Claude 会话编号
 * @param token 恢复进程令牌
 * @param env 运行环境
 */
function releaseWorker(
    sessionId: string,
    token: string,
    env: Readonly<NodeJS.ProcessEnv>,
): void {
    const paths = recoveryPaths(env, sessionId);
    releaseLaunchLock(paths.lockFile!, token);
    const state = readClaudeRecoverySession(sessionId, env);
    if (state?.worker?.token === token) {
        writeClaudeRecoverySession({...state, worker: null, updatedAt: nowIso()}, env);
    }
}

/**
 * 运行一个 Claude 会话的临时恢复进程
 * @param sessionId Claude 会话编号
 * @param token 恢复进程令牌
 * @param env 运行环境
 * @returns 恢复进程退出码
 */
export async function runClaudeRecoveryWorker(
    sessionId: string,
    token: string,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): Promise<number> {
    if (isSupervisedSession(env)) {
        return 0;
    }
    if (!SESSION_ID.test(sessionId) || !WORKER_TOKEN.test(token)) {
        return 2;
    }
    if (!await waitForWorkerOwnership(sessionId, token, env)) {
        return 3;
    }
    // 恢复期间也要记住开关变化，供下一次重试判断
    let disabled = false;
    let cancelled = false;
    let watcher: FSWatcher | undefined;
    try {
        const root = paraxStateRoot(env);
        const dbFile = basename(paraxDbPath(root));
        watcher = watch(root, (_, file) => {
            if (file !== null && file !== dbFile && file !== `${dbFile}-wal`) {
                return;
            }
            disabled = !isApiRecoveryEnabled(env);
            if (disabled) {
                const state = readClaudeRecoverySession(sessionId, env);
                if (state?.status === "waiting" && state.worker?.token === token) {
                    removeClaudeRecoverySession(sessionId, env);
                }
            }
        });
        disabled = !isApiRecoveryEnabled(env);
        while (true) {
            const before = readClaudeRecoverySession(sessionId, env);
            if (
                !before
                || before.worker?.token !== token
                || before.status !== "waiting"
                || before.failures < 1
                || before.failures > MAX_RECOVERY_FAILURES
            ) {
                return 0;
            }
            if (disabled) {
                removeClaudeRecoverySession(sessionId, env);
                return 0;
            }
            if (!await waitForRecovery(
                sessionId,
                token,
                recoveryDelayMs(before.failures, env),
                env,
            )) {
                return 0;
            }
            const current = readClaudeRecoverySession(sessionId, env);
            if (!current?.worker || current.worker.token !== token) {
                return 0;
            }
            writeClaudeRecoverySession({...current, status: "resuming", updatedAt: nowIso()}, env);

            const childEnv = stripClaudeParentEnv({
                ...env,
                PARAX_RECOVERY_WORKER_TOKEN: token,
                PARAX_RECOVERY_PERMISSION_MODE: current.permissionMode,
            });
            const child = spawn(
                env.PARAX_CLAUDE_RECOVERY_CLI || "claude",
                [
                    "--resume",
                    current.sessionId,
                    "--permission-mode",
                    current.permissionMode,
                    "--print",
                    "--output-format",
                    "json",
                    RECOVERY_PROMPT,
                ],
                {
                    cwd: current.cwd,
                    env: childEnv,
                    detached: process.platform !== "win32",
                    stdio: ["ignore", "inherit", "inherit"],
                },
            );
            const exitCode = await waitForChild(child, runTimeoutMs(env));
            if (exitCode === "cancelled") {
                cancelled = true;
                return 0;
            }
            const after = readClaudeRecoverySession(sessionId, env);
            if (!after) {
                return exitCode === 0 ? 0 : 1;
            }
            if (after.worker?.token !== token) {
                return 0;
            }
            if (after.status === "failed") {
                return 1;
            }
            if (after.status === "waiting" && after.failures > current.failures) {
                continue;
            }
            writeClaudeRecoverySession({
                ...after,
                status: exitCode === 0 ? "resumed" : "failed",
                updatedAt: nowIso(),
                worker: null,
            }, env);
            return exitCode === 0 ? 0 : 1;
        }
    } finally {
        watcher?.close();
        // 取消时由发起方确认原进程组退出后再清理会话和锁
        if (!cancelled) {
            releaseWorker(sessionId, token, env);
        }
    }
}

/**
 * 向已核对身份的恢复进程发送终止信号
 * @param state 恢复会话状态
 * @returns 是否成功发送信号
 */
function signalWorker(state: ClaudeRecoverySession): boolean {
    if (!state.worker || !ownsWorker(state)) {
        return false;
    }
    if (process.platform === "win32" && killWindowsTree(state.worker.pid)) {
        return true;
    }
    return terminateProcessGroup(state.worker.pid);
}

/**
 * 取消一个 Claude 恢复会话
 * @param sessionId Claude 会话编号
 * @param env 路径和运行环境
 * @returns 取消结果
 */
export function cancelClaudeRecovery(
    sessionId: string,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): {cancelled: boolean; reason: string} {
    if (!SESSION_ID.test(sessionId)) {
        return {cancelled: false, reason: "invalid session id"};
    }
    const state = readClaudeRecoverySession(sessionId, env);
    if (!state) {
        return {cancelled: false, reason: "session not found"};
    }
    const paths = recoveryPaths(env, sessionId);
    if (!state.worker) {
        const lock = readLaunchLock(paths.lockFile!);
        if (lock && launchLockActive(paths.lockFile!)) {
            return {cancelled: false, reason: "worker launch in progress"};
        }
        if (lock) {
            releaseLaunchLock(paths.lockFile!, lock.token);
        }
        removeClaudeRecoverySession(sessionId, env);
        return {cancelled: true, reason: "idle state removed"};
    }
    const {pid} = state.worker;
    if (!ownsWorker(state)) {
        if (!processOrGroupAlive(pid, pid)) {
            releaseLaunchLock(paths.lockFile!, state.worker.token);
            removeClaudeRecoverySession(sessionId, env);
            return {cancelled: true, reason: "stale worker state removed"};
        }
        return {cancelled: false, reason: "worker identity mismatch"};
    }
    if (!signalWorker(state)) {
        return {cancelled: false, reason: "worker signal failed"};
    }
    const deadline = Date.now() + CHILD_TERMINATION_GRACE_MS + 2_000;
    while (Date.now() < deadline && processOrGroupAlive(pid, pid)) {
        Bun.sleepSync(25);
    }
    if (processOrGroupAlive(pid, pid)) {
        return {cancelled: false, reason: "worker did not stop"};
    }
    releaseLaunchLock(paths.lockFile!, state.worker.token);
    removeClaudeRecoverySession(sessionId, env);
    return {cancelled: true, reason: "worker stopped"};
}

/**
 * 检查全部 Claude 恢复会话
 * @param env 路径环境变量
 * @returns 会话摘要以及等待、恢复、失效和损坏数量
 */
export function inspectClaudeRecovery(
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): ClaudeRecoveryInspection {
    const paths = recoveryPaths(env);
    const result: ClaudeRecoveryInspection = {
        sessions: 0,
        waiting: 0,
        resuming: 0,
        stale: 0,
        malformed: 0,
        records: [],
    };
    if (!existsSync(paths.sessionsDir)) {
        return result;
    }
    for (const file of readdirSync(paths.sessionsDir)) {
        if (!file.endsWith(".json")) {
            continue;
        }
        const sessionId = file.slice(0, -".json".length);
        if (!SESSION_ID.test(sessionId)) {
            result.malformed++;
            continue;
        }
        const state = readClaudeRecoverySession(sessionId, env);
        if (!state) {
            result.malformed++;
            continue;
        }
        result.sessions++;
        result.records.push({
            sessionId: state.sessionId,
            skill: state.skill,
            status: state.status,
            failures: state.failures,
            lastError: state.lastError,
            workerPid: state.worker?.pid ?? null,
        });
        if (state.status === "waiting") {
            result.waiting++;
        }
        if (state.status === "resuming") {
            result.resuming++;
        }
        const missingWorker = (state.status === "waiting" || state.status === "resuming")
            && !state.worker
            && !launchLockActive(recoveryPaths(env, sessionId).lockFile!);
        if ((state.worker && !ownsWorker(state)) || missingWorker) {
            result.stale++;
        }
    }
    result.records.sort((left, right) => left.sessionId.localeCompare(right.sessionId));
    return result;
}

/**
 * 停止全部可核对所有权的 Claude 恢复进程
 * @param env 路径和运行环境
 * @returns 停止、拒绝和失效数量
 */
export function stopAllClaudeRecoveryWorkers(
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): ClaudeRecoveryStopSummary {
    const paths = recoveryPaths(env);
    const result: ClaudeRecoveryStopSummary = {stopped: 0, refused: 0, stale: 0};
    if (!existsSync(paths.sessionsDir)) {
        return result;
    }
    for (const file of readdirSync(paths.sessionsDir)) {
        if (!file.endsWith(".json")) {
            continue;
        }
        const sessionId = file.slice(0, -".json".length);
        if (!SESSION_ID.test(sessionId)) {
            result.stale++;
            continue;
        }
        const state = readClaudeRecoverySession(sessionId, env);
        if (!state) {
            result.stale++;
            continue;
        }
        if (!state.worker) {
            const sessionPaths = recoveryPaths(env, sessionId);
            if (launchLockActive(sessionPaths.lockFile!)) {
                result.refused++;
            } else if (state.status === "waiting" || state.status === "resuming") {
                result.stale++;
            }
            continue;
        }
        const cancelled = cancelClaudeRecovery(sessionId, env);
        if (cancelled.cancelled) {
            if (cancelled.reason === "worker stopped") {
                result.stopped++;
            }
        } else if (cancelled.reason === "worker identity mismatch") {
            result.refused++;
        } else {
            result.stale++;
        }
    }
    return result;
}
