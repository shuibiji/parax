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
import {isAbsolute, join, resolve} from "node:path";

import {getConfigValue} from "../bin/parax-config.ts";
import {writeFileAtomic} from "./file-transaction.ts";
import {paraxStateRoot} from "./project-settings.ts";

// 恢复状态格式版本
const RECOVERY_VERSION = 1 as const;
// 单个会话允许的失败次数
const MAX_FAILURES = 3;
// 启动锁在无有效所有者时的回收宽限
const LOCK_GRACE_MS = 5_000;
// 恢复子进程的运行上限
const DEFAULT_RUN_TIMEOUT_MS = 30 * 60 * 1_000;
// 恢复子进程超时后的强制终止宽限
const CHILD_TERMINATION_GRACE_MS = 2_000;
// 恢复进程命令行身份标记
export const CLAUDE_RECOVERY_WORKER_MARKER = "parax-claude-recovery-worker";
// Claude 恢复提示
const RECOVERY_PROMPT = "Continue the interrupted ParaX workflow after the transient Claude API failure. Read the current repository, artifacts, transcript context, and external state before acting. Do not repeat completed commits, pushes, releases, upgrades, writes, or reports. Preserve every user decision and permission boundary. If a new user answer, approval, or permission is required, stop and report exactly what is needed.";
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
export type ClaudeRecoveryStatus = (typeof RECOVERY_STATUSES)[number];

/**
 * Claude 恢复进程状态
 */
export interface ClaudeRecoveryWorker {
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
export interface ClaudeRecoveryHookResult {
    action: string;
    output?: Record<string, unknown>;
}

/**
 * 恢复状态路径
 */
export interface ClaudeRecoveryPaths {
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
export interface ClaudeRecoveryInspection {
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
export interface ClaudeRecoveryRecord {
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
export interface ClaudeRecoveryStopSummary {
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
 * 判断文本是否是规范 ISO 时间
 * @param value 待检查值
 * @returns 是否为规范时间
 */
function validIsoDate(value: unknown): value is string {
    if (typeof value !== "string") {
        return false;
    }
    try {
        return new Date(value).toISOString() === value;
    } catch {
        return false;
    }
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
        && validIsoDate(worker.startedAt)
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
        && (state.failures as number) <= MAX_FAILURES
        && (state.lastError === null || typeof state.lastError === "string")
        && validIsoDate(state.updatedAt)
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
export function removeClaudeRecoverySession(
    sessionId: string,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): void {
    rmSync(recoveryPaths(env, sessionId).sessionFile!, {force: true});
}

/**
 * 读取恢复功能开关
 * @param env 路径环境变量
 * @returns 是否明确开启
 */
function recoveryEnabled(env: Readonly<NodeJS.ProcessEnv>): boolean {
    try {
        return getConfigValue("claude_api_recovery", env) === "true";
    } catch {
        return false;
    }
}

/**
 * 读取进程是否仍然存活
 * @param pid 进程编号
 * @returns 进程是否存活
 */
function processAlive(pid: number): boolean {
    if (!positiveInteger(pid)) {
        return false;
    }
    if (process.platform === "linux") {
        try {
            const state = readFileSync(`/proc/${pid}/stat`, "utf8").match(/^.*\)\s+([A-Z])/s)?.[1];
            if (state === "Z" || state === "X") {
                return false;
            }
        } catch {
            // proc 不可读时继续使用进程信号探测
        }
    }
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return (error as NodeJS.ErrnoException).code === "EPERM";
    }
}

/**
 * 读取进程命令行
 * @param pid 进程编号
 * @returns 进程命令行或空字符串
 */
function processCommand(pid: number): string {
    if (!processAlive(pid)) {
        return "";
    }
    try {
        if (process.platform === "linux") {
            return readFileSync(`/proc/${pid}/cmdline`, "utf8").replaceAll("\0", " ").trim();
        }
        if (process.platform === "darwin") {
            return execFileSync("ps", ["-p", String(pid), "-o", "command="], {
                encoding: "utf8",
                stdio: ["ignore", "pipe", "ignore"],
            }).trim();
        }
        if (process.platform === "win32") {
            return execFileSync(
                "wmic",
                ["process", "where", `processid=${pid}`, "get", "commandline"],
                {encoding: "utf8", stdio: ["ignore", "pipe", "ignore"]},
            ).trim();
        }
    } catch {
        // 命令行不可读时按身份不明处理
    }
    return "";
}

/**
 * 核对恢复进程身份
 * @param state 恢复会话状态
 * @returns 进程是否仍由 ParaX 管理
 */
function ownsWorker(state: ClaudeRecoverySession): boolean {
    const worker = state.worker;
    if (!worker || !processAlive(worker.pid)) {
        return false;
    }
    const command = processCommand(worker.pid);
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
    if (processAlive(lock.pid)) {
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
    const workerEntry = join(import.meta.dirname, "..", "bin", "parax-claude-recovery.ts");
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
            throw new Error("Claude recovery worker did not receive a process id");
        }
        childPid = child.pid;
        transferLaunchLock(paths.lockFile!, token, childPid);
        writeClaudeRecoverySession({
            ...state,
            worker: {pid: childPid, token, startedAt: nowIso()},
            updatedAt: nowIso(),
        }, env);
        child.unref();
        return "spawned";
    } catch {
        if (childPid !== null) {
            try {
                if (process.platform === "win32") {
                    process.kill(childPid, "SIGTERM");
                } else {
                    process.kill(-childPid, "SIGTERM");
                }
            } catch {
                try {
                    process.kill(childPid, "SIGTERM");
                } catch {
                    // 已退出的启动进程无需再次终止
                }
            }
        }
        releaseLaunchLock(paths.lockFile!, token);
        return "failed";
    } finally {
        if (descriptor !== null) {
            closeSync(descriptor);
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
            reason: "ParaX recovery is disabled, but its running process could not be stopped safely. Check `parax recovery status` before retrying this message.",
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
    if (!recoveryEnabled(env)) {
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
                reason: "ParaX is recovering this Claude session. Wait for recovery to finish or run `parax recovery cancel <session-id>`, then submit the message again.",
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
                    reason: "ParaX could not safely stop the pending recovery process. Check `parax recovery status` before retrying this message.",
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
        return {action: "worker-already-running"};
    }
    if (
        state.status === "resuming"
        && (
            !state.worker
            || !workerOwned
            || env.PARAX_RECOVERY_WORKER_TOKEN !== state.worker.token
        )
    ) {
        return markFailed(state, "stale_worker", env);
    }
    if (state.status !== "active" && state.status !== "resuming") {
        return markFailed(state, "invalid_recovery_state", env);
    }
    if (state.failures >= MAX_FAILURES) {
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
    if (!recoveryEnabled(env)) {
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
 * 解析恢复等待时间
 * @param failure 失败次数
 * @param env 运行环境
 * @returns 等待毫秒数
 */
function recoveryDelayMs(failure: number, env: Readonly<NodeJS.ProcessEnv>): number {
    const configured = env.PARAX_CLAUDE_RECOVERY_DELAYS_MS
        ?.split(",")
        .map((value) => Number.parseInt(value.trim(), 10))
        .filter((value) => Number.isInteger(value) && value >= 0);
    const delays = configured?.length ? configured : [5_000, 20_000, 60_000];
    return delays[Math.min(Math.max(1, failure), delays.length) - 1]!;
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
 * 等待恢复子进程结束或超时
 * @param child Claude 子进程
 * @param timeoutMs 运行上限
 * @returns 子进程退出码或空值
 */
async function waitForChild(
    child: ReturnType<typeof spawn>,
    timeoutMs: number,
): Promise<number | null> {
    return await new Promise((resolveExit) => {
        let settled = false;
        let timedOut = false;
        let forceTimeout: ReturnType<typeof setTimeout> | undefined;
        /**
         * 完成子进程等待并清理计时器
         * @param code 子进程退出码
         */
        const finish = (code: number | null): void => {
            if (settled) {
                return;
            }
            settled = true;
            clearTimeout(timeout);
            if (forceTimeout) {
                clearTimeout(forceTimeout);
            }
            resolveExit(code);
        };
        const timeout = setTimeout(() => {
            timedOut = true;
            try {
                child.kill("SIGTERM");
            } catch {
                // 已退出的子进程无需再次终止
            }
            forceTimeout = setTimeout(() => {
                try {
                    child.kill("SIGKILL");
                } catch {
                    // 已退出的子进程无需强制终止
                }
            }, CHILD_TERMINATION_GRACE_MS);
        }, timeoutMs);
        child.once("error", () => finish(null));
        child.once("exit", (code) => finish(timedOut ? null : code));
    });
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
    if (!SESSION_ID.test(sessionId) || !WORKER_TOKEN.test(token)) {
        return 2;
    }
    if (!await waitForWorkerOwnership(sessionId, token, env)) {
        return 3;
    }
    // 恢复期间也要记住开关变化，供下一次重试判断
    let disabled = false;
    let watcher: FSWatcher | undefined;
    try {
        watcher = watch(paraxStateRoot(env), (_, file) => {
            if (file !== null && file !== "account.db" && file !== "account.db-wal") {
                return;
            }
            disabled = !recoveryEnabled(env);
            if (disabled) {
                const state = readClaudeRecoverySession(sessionId, env);
                if (state?.status === "waiting" && state.worker?.token === token) {
                    removeClaudeRecoverySession(sessionId, env);
                }
            }
        });
        disabled = !recoveryEnabled(env);
        while (true) {
            const before = readClaudeRecoverySession(sessionId, env);
            if (
                !before
                || before.worker?.token !== token
                || before.status !== "waiting"
                || before.failures < 1
                || before.failures > MAX_FAILURES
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

            const childEnv: NodeJS.ProcessEnv = {
                ...env,
                PARAX_RECOVERY_WORKER_TOKEN: token,
                PARAX_RECOVERY_PERMISSION_MODE: current.permissionMode,
            };
            delete childEnv.CLAUDECODE;
            delete childEnv.CLAUDE_CODE_ENTRYPOINT;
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
                    stdio: ["ignore", "inherit", "inherit"],
                },
            );
            const exitCode = await waitForChild(child, runTimeoutMs(env));
            const after = readClaudeRecoverySession(sessionId, env);
            if (!after) {
                return exitCode === 0 ? 0 : 1;
            }
            if (after.worker?.token !== token) {
                return 0;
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
        releaseWorker(sessionId, token, env);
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
    try {
        if (process.platform === "win32") {
            const result = execFileSync(
                "taskkill",
                ["/PID", String(state.worker.pid), "/T", "/F"],
                {encoding: "utf8", stdio: ["ignore", "pipe", "ignore"]},
            );
            return typeof result === "string";
        }
        process.kill(-state.worker.pid, "SIGTERM");
        return true;
    } catch {
        try {
            process.kill(state.worker.pid, "SIGTERM");
            return true;
        } catch {
            return false;
        }
    }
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
    if (!ownsWorker(state)) {
        if (!processAlive(state.worker.pid)) {
            releaseLaunchLock(paths.lockFile!, state.worker.token);
            removeClaudeRecoverySession(sessionId, env);
            return {cancelled: true, reason: "stale worker state removed"};
        }
        return {cancelled: false, reason: "worker identity mismatch"};
    }
    if (!signalWorker(state)) {
        return {cancelled: false, reason: "worker signal failed"};
    }
    const deadline = Date.now() + 2_000;
    while (Date.now() < deadline && processAlive(state.worker.pid)) {
        Bun.sleepSync(25);
    }
    if (processAlive(state.worker.pid)) {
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
            const paths = recoveryPaths(env, sessionId);
            if (launchLockActive(paths.lockFile!)) {
                result.refused++;
            } else if (state.status === "waiting" || state.status === "resuming") {
                result.stale++;
            }
            continue;
        }
        const cancelled = cancelClaudeRecovery(sessionId, env);
        if (cancelled.cancelled) {
            result.stopped++;
        } else if (cancelled.reason === "worker identity mismatch") {
            result.refused++;
        } else {
            result.stale++;
        }
    }
    return result;
}
