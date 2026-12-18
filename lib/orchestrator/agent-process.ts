/**
 * @fileoverview 异步监督三家工作命令，分流保存日志并返回本次调用的回执
 */
import {SQLiteError} from "bun:sqlite";
import {closeSync, mkdirSync, openSync, writeSync} from "node:fs";
import {join} from "node:path";
import {type AgentName, authFailureReason, runtimeBinEnv} from "../agents";
import {codexChildEnv} from "../agents/codex";
import {newId, projectStateDir, utcNow} from "../db";
import {collectDescendants, drainStreamWithTimeout, isProcessAlive, terminateProcessTree} from "./process-manager";
import {checkManagedReceipt} from "./autopilot-policy";
import {listJobRuns} from "./job-store";
import type {RunStatus} from "./job-types";

export const SUPERVISED_JOB_ID_ENV = "PARAX_SUPERVISED_JOB_ID";
const SESSION_KIND_ENV = "PARAX_SESSION_KIND";

type EndStatus = Exclude<RunStatus, "starting" | "running">;
export type ProcessOwner = Partial<Pick<SupervisedResult, "pid" | "processGroupId">>;
export interface SupervisedResult {
    status: EndStatus;
    jobStatus: "gate_pending" | null;
    pid: number | null;
    processGroupId: number | null;
    exitCode: number | null;
    finishedAt: string;
    stdoutPath: string;
    stderrPath: string;
    reportedModel: string | null;
    reportedEffort: string | null;
    cliSessionId: string | null;
    escapedDescendants: number[];
}
type ToolBlock = {type: "tool_use"; name: string; id: string} | {type: "tool_result"; tool_use_id: string};
interface NativeEvent {
    type?: string;
    subtype?: string;
    item?: {type: "command_execution"; id: string} | {type: "agent_message"; text?: unknown};
    message?: string | {content?: ToolBlock[]; model?: unknown};
    error?: string | {message?: unknown};
    is_error?: boolean;
    status?: string;
    result?: unknown;
    response?: unknown;
    thread_id?: unknown;
    session_id?: unknown;
    conversation_id?: unknown;
    model?: unknown;
    effort?: unknown;
    model_reasoning_effort?: unknown;
    reasoning_effort?: unknown;
}
interface RunOptions {
    jobId: string;
    agent: AgentName;
    stateRoot: string;
    slug: string;
    repoRoot: string;
    prompt: string;
    modelOverride?: string | null;
    effortOverride?: string | null;
    resumeSessionId?: string;
    command?: string[];
    timeoutMs?: number;
    idleMs?: number;
    graceMs?: number;
    drainTimeoutMs?: number;
    signal?: AbortSignal;
    gateSignal?: AbortSignal;
    onStart?: (ownership: {pid: number; processGroupId: number | null; stdoutPath: string; stderrPath: string}) => void;
}

type WatchdogStop = "interrupted" | "gate_pending" | "timeout" | null;
interface WatchdogState {
    lastOutputAt: number;
    lastValidEventAt: number;
    hasActiveChildCommand: boolean;
    hardDeadlineAt: number;
}

/**
 * 判断停止原因，活跃命令只豁免空闲检查
 * @param state 本步的活动记录和固定截止时间
 * @param now 当前时间，单位为毫秒
 * @param idleMs 两类活动都停止后允许等待的毫秒数
 * @param signal 外部停止信号
 * @param gateSignal 人工关口信号
 */
export function checkWatchdog(state: WatchdogState, now: number, idleMs: number,
    signal?: AbortSignal, gateSignal?: AbortSignal): WatchdogStop {
    if (signal?.aborted) {
        return "interrupted";
    }
    if (gateSignal?.aborted) {
        return "gate_pending";
    }
    const idle = now - Math.max(state.lastOutputAt, state.lastValidEventAt) >= idleMs;
    if (now >= state.hardDeadlineAt || (idle && !state.hasActiveChildCommand)) {
        return "timeout";
    }
    return null;
}

/**
 * 按三家原生权限约束外审进程
 * @param agent 本次只读工具
 */
export function readonlyCommand(agent: AgentName) {
    if (agent === "codex") {
        return [agent, "-c", 'sandbox_mode="read-only"'];
    }
    if (agent === "claude") {
        return [agent, "--permission-mode", "dontAsk", "--tools", "Read,Glob,Grep", "--allowedTools", "Read,Glob,Grep",
            "--strict-mcp-config", "--disable-slash-commands"];
    }
    return [agent, "--mode", "plan", "--sandbox", "--disable-slash-commands", "--settings",
        JSON.stringify({permissions: {deny: ["write_file(*)", "command(*)"]}})];
}

/**
 * 按原生参数传递明确指定的模型、档位和续接标识
 * @param options 本次调用参数
 */
function argv(options: RunOptions) {
    const {agent, modelOverride, effortOverride, resumeSessionId, prompt} = options;
    const command = options.command ?? [agent];
    const model = modelOverride ? ["--model", modelOverride] : [];
    if (agent === "codex") {
        return [...command, "exec", ...(resumeSessionId ? ["resume", resumeSessionId] : []), "-", "--json",
            "-c", 'web_search="cached"', ...model,
            ...(effortOverride ? ["-c", `model_reasoning_effort=${JSON.stringify(effortOverride)}`] : [])];
    }
    const args = [...model, ...(effortOverride ? ["--effort", effortOverride] : []),
        ...(resumeSessionId ? ["--resume", resumeSessionId] : [])];
    return agent === "claude" ? [...command, "-p", "--output-format", "stream-json", "--verbose", ...args]
        : [...command, "--output-format", "json", ...args, `-p=${prompt}`];
}

/**
 * 数据库争锁时让出事件循环，保持双流可读
 * @param write 本次要提交的同步写操作
 */
export async function withSqliteBusyRetry<T>(write: () => T): Promise<T> {
    const deadline = Date.now() + 5000;
    while (true) {
        try {
            return write();
        } catch (error) {
            if (!(error instanceof SQLiteError) || error.code !== "SQLITE_BUSY" || Date.now() >= deadline) {
                throw error;
            }
            await Bun.sleep(10);
        }
    }
}

const NETWORK_ERROR =
    /network[ _-]error|fetch failed|connection (?:reset|refused)|\b(?:ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT)\b/i;

type Reported = Pick<SupervisedResult, "reportedModel" | "reportedEffort" | "cliSessionId">;

/**
 * 从有效事件中提取工具披露的会话、模型和档位
 * @param agent 工作命令
 * @param data 已识别的原生事件
 * @param reported 本次调用已收到的实报值
 */
function recordMetadata(agent: AgentName, data: NativeEvent, reported: Reported) {
    let session;
    if (agent === "codex") {
        session = data.thread_id;
    } else if (agent === "claude") {
        session = data.session_id;
    } else {
        session = data.conversation_id;
    }
    const messageBody = typeof data.message === "object" ? data.message : undefined;
    const model = data.model ?? (data.type === "assistant" ? messageBody?.model : null);
    const effort = data.effort ?? data.model_reasoning_effort ?? data.reasoning_effort;
    if (typeof session === "string" && session.trim()) {
        reported.cliSessionId = session;
    }
    if (typeof model === "string" && model.trim()) {
        reported.reportedModel = model;
    }
    if (typeof effort === "string" && effort.trim()) {
        reported.reportedEffort = effort;
    }
}

/**
 * 跟踪原生事件中的进展和终态，命令输出与普通正文不参与元数据推断
 * @param agent 工作命令
 * @param state 看门狗的活动记录
 */
function trackEvents(agent: AgentName, state: WatchdogState) {
    const commands = new Set<string>();
    const reported: Reported = {reportedModel: null, reportedEffort: null, cliSessionId: null};
    let completed = false;
    let failed = false;
    let hasContent = false;
    let diagnostic: EndStatus | null = null;
    let awaitingRecovery = false;

    /**
     * 按相同顺序归并原生错误与错误流诊断，保留已识别的高优先级类别
     * @param error 工具披露的原始错误文本
     */
    function noteError(error: string) {
        if (diagnostic === "auth_failed" || authFailureReason(error) || /authentication_error|auth_failed/i.test(error)) {
            diagnostic = "auth_failed";
        } else if (diagnostic === "quota_exceeded"
            || /insufficient_quota|quota[ _-]exceeded|exceeded your (?:current )?quota|usage limit reached/i.test(error)) {
            diagnostic = "quota_exceeded";
        } else if (diagnostic === "rate_limited" || /rate[ _-]limit|too many requests|\b429\b/i.test(error)) {
            diagnostic = "rate_limited";
        } else if (NETWORK_ERROR.test(error)) {
            diagnostic = "network_error";
        }
    }

    /**
     * 解析一条完整事件
     * @param line 原生 JSON 记录
     */
    function event(line: string) {
        let data: NativeEvent | null;
        try {
            data = JSON.parse(line);
        } catch {
            return;
        }
        if (!data) {
            return;
        }
        const {type} = data;
        const error = typeof data.error === "object" ? data.error?.message ?? data.error : data.error;
        if (agent === "codex") {
            if (type === "item.started" || type === "item.completed") {
                const item = data.item;
                if (item?.type === "command_execution") {
                    if (type === "item.started") {
                        commands.add(item.id);
                    } else {
                        commands.delete(item.id);
                    }
                } else if (type === "item.completed" && item?.type === "agent_message"
                    && typeof item.text === "string" && item.text.trim()) {
                    hasContent = true;
                    awaitingRecovery = false;
                }
            } else if (type === "turn.failed" || type === "error") {
                failed ||= type === "turn.failed";
                completed = false;
                awaitingRecovery = true;
                const message = data.message ?? error;
                noteError(typeof message === "string" ? message : JSON.stringify(message ?? ""));
            } else if (type === "turn.completed") {
                completed = true;
            } else if (type !== "thread.started" && type !== "turn.started") {
                return;
            }
        } else if (agent === "claude" && (type === "assistant" || type === "user")) {
            const content = typeof data.message === "object" ? data.message?.content : undefined;
            if (Array.isArray(content)) {
                for (const block of content) {
                    if (block.type === "tool_use" && block.name === "Bash") {
                        commands.add(block.id);
                    } else if (block.type === "tool_result") {
                        commands.delete(block.tool_use_id);
                    }
                }
            }
        } else if ((agent === "claude" && type === "result") || agent === "agy") {
            completed = agent === "claude" ? data.subtype === "success" && data.is_error !== true : data.status === "SUCCESS";
            failed = !completed;
            const answer = agent === "claude" ? data.result : data.response;
            if (failed) {
                const message = error ?? answer ?? data.status;
                noteError(typeof message === "string" ? message : JSON.stringify(message ?? ""));
            } else if (typeof answer === "string") {
                hasContent = !!answer.trim();
            }
        } else if (agent !== "claude" || type !== "system" || data.subtype !== "init") {
            return;
        }
        state.hasActiveChildCommand = commands.size > 0;
        state.lastValidEventAt = Date.now();
        recordMetadata(agent, data, reported);
    }

    return {
        reported, event, noteError,
        /**
         * 核对原生终态、退出码和续接会话
         * @param exitCode 真实退出码
         * @param resumeId 指定续接的会话标识
         */
        finish(exitCode: number | null, resumeId?: string): EndStatus {
            if (exitCode !== 0 || failed || awaitingRecovery || !completed) {
                const empty = agent === "codex" && exitCode === 0 && !failed && !awaitingRecovery && !hasContent;
                return diagnostic ?? (empty ? "no_content" : "failed");
            }
            if (resumeId && reported.cliSessionId !== resumeId) {
                return "failed";
            }
            return hasContent ? "ok" : "no_content";
        },
    };
}

/**
 * 分别解码标准输出和错误流，结束时处理两边的尾行
 * @param agent 工作命令
 * @param state 看门狗的活动记录
 */
function observeOutput(agent: AgentName, state: WatchdogState) {
    const events = trackEvents(agent, state);
    let pending = "";
    const decoder = new TextDecoder();
    const stderrDecoder = new TextDecoder();
    let stderrLine = "";

    return {
        reported: events.reported,
        /**
         * 保留跨块的字符和未结束的事件行
         * @param chunk 标准输出字节
         */
        receive(chunk: Uint8Array) {
            pending += decoder.decode(chunk, {stream: true});
            if (agent !== "agy" && pending.includes("\n")) {
                const lines = pending.split("\n");
                pending = lines.pop()!;
                for (const line of lines) {
                    events.event(line);
                }
            }
        },
        /**
         * 按完整行处理诊断，让分块写入和一次写入得到相同结果
         * @param chunk 标准错误字节
         */
        receiveError(chunk: Uint8Array) {
            const lines = (stderrLine + stderrDecoder.decode(chunk, {stream: true})).split("\n");
            stderrLine = lines.pop()!;
            for (const line of lines) {
                events.noteError(line);
            }
        },
        /**
         * 处理尾行后判定本次调用的结果
         * @param exitCode 真实退出码
         * @param resumeId 指定续接的会话标识
         */
        finish(exitCode: number | null, resumeId?: string): EndStatus {
            events.noteError(stderrLine + stderrDecoder.decode());
            if (pending) {
                events.event(pending + decoder.decode());
            }
            return events.finish(exitCode, resumeId);
        },
    };
}

/**
 * 设置受管进程的环境和输入，启动失败时写入错误日志
 * @param options 调用参数
 * @param stop 启动前已收到的停止原因
 * @param err 错误日志描述符
 */
function spawnTool(options: RunOptions, stop: WatchdogStop, err: number) {
    const {agent} = options;
    const env = agent === "codex" ? codexChildEnv() : runtimeBinEnv();
    if (agent === "claude") {
        delete env.CLAUDECODE;
        delete env.CLAUDE_CODE_ENTRYPOINT;
    }
    env[SUPERVISED_JOB_ID_ENV] = options.jobId;
    env[SESSION_KIND_ENV] = "spawned";
    if (stop) {
        return;
    }
    try {
        return Bun.spawn(argv(options), {cwd: options.repoRoot, env, detached: process.platform !== "win32",
            stdin: Buffer.from(agent === "agy" ? "" : options.prompt), stdout: "pipe", stderr: "pipe"});
    } catch (error) {
        writeSync(err, String(error));
    }
}

/**
 * 监听停止信号和超时，进程退出后撤销计时并等候回收
 * @param child 受管进程
 * @param options 调用参数和父控信号
 * @param state 看门狗的活动记录
 * @param idleMs 空闲时限
 * @param timeoutMs 本次调用的总时限
 */
function watchChild(child: Bun.Subprocess, options: RunOptions, state: WatchdogState, idleMs: number, timeoutMs: number) {
    const {agent, signal, gateSignal} = options;
    let stop: WatchdogStop = null;
    const pid = child.pid;
    const processGroupId = process.platform === "win32" ? null : pid;
    const marker = `${SUPERVISED_JOB_ID_ENV}=${options.jobId}`;
    /**
     * 回收本次调用的进程组和脱组后代
     */
    const terminate = () => terminateProcessTree(pid, processGroupId, options.graceMs, marker);
    let cleanup: ReturnType<typeof terminate> | undefined;
    /**
     * 按首次停步原因启动一次回收
     */
    const tick = () => {
        stop ??= checkWatchdog(state, Date.now(), idleMs, signal, gateSignal);
        if (stop) {
            cleanup ??= terminate();
        }
    };
    const deadline = setTimeout(() => {
        stop ??= "timeout";
        tick();
    }, state.hardDeadlineAt - Date.now());
    /**
     * AGY 退出时才交回 JSON，空闲时从进程树确认仍在运行的命令
     */
    const checkIdle = async () => {
        if (agent === "agy" && Date.now() - state.lastOutputAt >= idleMs) {
            const active = new Set<number>();
            await collectDescendants(pid, active);
            state.hasActiveChildCommand = [...active].some(id => isProcessAlive(id));
        }
        if (child.exitCode === null && !stop) {
            tick();
            idle = setTimeout(checkIdle, Math.min(100, idleMs));
        }
    };
    let idle = idleMs < timeoutMs ? setTimeout(checkIdle, idleMs) : undefined;
    signal?.addEventListener("abort", tick);
    gateSignal?.addEventListener("abort", tick);
    const exited = child.exited.then(() => {
        clearTimeout(deadline);
        clearTimeout(idle);
        return utcNow();
    });
    return {
        pid, processGroupId, exited,
        /**
         * 组长退出后仍可能有后代持管，回收完成再撤销监听
         */
        async reap() {
            try {
                return await (cleanup ??= terminate());
            } finally {
                signal?.removeEventListener("abort", tick);
                gateSignal?.removeEventListener("abort", tick);
            }
        },
        /**
         * 读取排空期间仍可收到的停止原因
         */
        get stop() {
            return stop;
        },
    };
}

/**
 * 拉起一个受管调用，退出后交回进程归属、日志位置和原生回执
 * @param options 调用参数和父控信号
 */
export async function runSupervised(options: RunOptions): Promise<SupervisedResult> {
    const {agent, stateRoot, slug, signal, gateSignal, timeoutMs = 300_000, idleMs = timeoutMs} = options;
    const start = Date.now();
    const state = {lastOutputAt: start, lastValidEventAt: start, hasActiveChildCommand: false, hardDeadlineAt: start + timeoutMs};
    const output = observeOutput(agent, state);
    const initialStop = checkWatchdog(state, Date.now(), idleMs, signal, gateSignal);
    const dir = join(projectStateDir(stateRoot, slug), "logs");
    mkdirSync(dir, {recursive: true});
    // 用已认领的调用编号保留每次错误日志，续跑后仍能逐次核对
    const run = listJobRuns(stateRoot, options.jobId).findLast(row => row.status === "starting");
    const prefix = join(dir, run?.id ?? newId());
    const stdoutPath = `${prefix}.stdout.log`;
    const stderrPath = `${prefix}.stderr.log`;
    const out = openSync(stdoutPath, "wx", 0o600);
    let err: number | undefined;
    try {
        err = openSync(stderrPath, "wx", 0o600);
        const child = spawnTool(options, initialStop, err);
        if (!child) {
            let startStatus: EndStatus = "unavailable";
            if (initialStop === "timeout") {
                startStatus = "timeout";
            } else if (initialStop) {
                startStatus = "interrupted";
            }
            const jobStatus = initialStop === "gate_pending" ? initialStop : null;
            return {status: startStatus, jobStatus, pid: null, processGroupId: null, exitCode: null, finishedAt: utcNow(),
                stdoutPath, stderrPath, ...output.reported, escapedDescendants: []};
        }
        const watch = watchChild(child, options, state, idleMs, timeoutMs);
        const {pid, processGroupId, exited} = watch;
        const stdoutPump = drainStreamWithTimeout(child.stdout, (chunk) => {
            state.lastOutputAt = Date.now();
            writeSync(out, chunk);
            output.receive(chunk);
        }, options.drainTimeoutMs, exited);
        const stderrPump = drainStreamWithTimeout(child.stderr, (chunk) => {
            state.lastOutputAt = Date.now();
            writeSync(err!, chunk);
            output.receiveError(chunk);
        }, options.drainTimeoutMs, exited);
        let cleanup;
        try {
            await Promise.all([exited, stdoutPump, stderrPump,
                withSqliteBusyRetry(() => options.onStart?.({pid, processGroupId, stdoutPath, stderrPath}))]);
        } finally {
            cleanup = await watch.reap();
            await Promise.allSettled([exited, stdoutPump, stderrPump]);
        }
        const status = output.finish(child.exitCode, options.resumeSessionId);
        const {stop} = watch;
        // 失败调用也可能直接补账，先把当前回执的关口交还父控
        const managedGate = !stop && run?.run_kind === "step" && checkManagedReceipt(stateRoot, options.jobId);
        return {status: stop === "gate_pending" ? "interrupted" : stop ?? status,
            jobStatus: stop === "gate_pending" || managedGate ? "gate_pending" : null,
            pid, processGroupId, exitCode: child.exitCode, finishedAt: await exited, stdoutPath, stderrPath, ...output.reported, ...cleanup};
    } finally {
        closeSync(out);
        if (err !== undefined) {
            closeSync(err);
        }
    }
}
