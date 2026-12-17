/**
 * @fileoverview 异步监督三家工作命令，分流保存日志并返回本次调用的回执
 */
import {SQLiteError} from "bun:sqlite";
import {closeSync, mkdirSync, openSync, writeSync} from "node:fs";
import {join} from "node:path";
import {type AgentName, authFailureReason, runtimeBinEnv} from "../agents";
import {codexChildEnv} from "../agents/codex";
import {newId, projectStateDir, utcNow} from "../db";
import {collectDescendants, drainStreamWithTimeout, isProcessAlive, terminateProcessTree} from "./process-tree";
import type {RunStatus} from "./types";
import {checkWatchdog} from "./watchdog";

export const SUPERVISED_JOB_ID_ENV = "PARAX_SUPERVISED_JOB_ID";
export const SESSION_KIND_ENV = "PARAX_SESSION_KIND";

type EndStatus = Exclude<RunStatus, "starting" | "running">;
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
    onStart?: (ownership: {pid: number; pgid: number | null; stdoutPath: string; stderrPath: string}) => void;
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

/**
 * 跟踪原生事件中的进展和终态，命令输出与普通正文不参与元数据推断
 * @param agent 工作命令
 * @param state 看门狗的活动记录
 */
function observeOutput(agent: AgentName, state: Parameters<typeof checkWatchdog>[0]) {
    const commands = new Set<string>();
    const reported = {reportedModel: null as string | null, reportedEffort: null as string | null, cliSessionId: null as string | null};
    let completed = false;
    let failed = false;
    let hasContent = false;
    let diagnostic: EndStatus | null = null;
    let awaitingRecovery = false;
    let pending = "";
    const decoder = new TextDecoder();
    const stderrDecoder = new TextDecoder();
    let stderrLine = "";

    /**
     * 按相同顺序归并原生错误与错误流诊断，保留已识别的高优先级类别
     * @param error 工具披露的原始错误文本
     */
    function noteError(error: string) {
        if (diagnostic === "auth_failed" || authFailureReason(error) || /authentication_error|auth_failed/i.test(error)) {
            diagnostic = "auth_failed";
        } else if (diagnostic === "quota_exceeded" || /insufficient_quota|quota[ _-]exceeded|exceeded your (?:current )?quota|usage limit reached/i.test(error)) {
            diagnostic = "quota_exceeded";
        } else if (diagnostic === "rate_limited" || /rate[ _-]limit|too many requests|\b429\b/i.test(error)) {
            diagnostic = "rate_limited";
        } else if (/network[ _-]error|fetch failed|connection (?:reset|refused)|\b(?:ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT)\b/i.test(error)) {
            diagnostic = "network_error";
        }
    }

    /**
     * 解析一条完整事件
     * @param line 原生 JSON 记录
     */
    function event(line: string) {
        let data;
        try {
            data = JSON.parse(line);
        } catch {
            return;
        }
        const type = data?.type;
        if (agent === "codex") {
            if (type === "item.started" || type === "item.completed") {
                const item = data.item;
                if (item?.type === "command_execution") {
                    if (type === "item.started") {
                        commands.add(item.id);
                    } else {
                        commands.delete(item.id);
                    }
                } else if (type === "item.completed" && item?.type === "agent_message" && typeof item.text === "string" && item.text.trim()) {
                    hasContent = true;
                    awaitingRecovery = false;
                }
            } else if (type === "turn.failed" || type === "error") {
                failed ||= type === "turn.failed";
                completed = false;
                awaitingRecovery = true;
                const message = data.message ?? data.error?.message ?? data.error;
                noteError(typeof message === "string" ? message : JSON.stringify(message ?? ""));
            } else if (type === "turn.completed") {
                completed = true;
            } else if (type !== "thread.started" && type !== "turn.started") {
                return;
            }
        } else if (agent === "claude" && (type === "assistant" || type === "user")) {
            const content = data.message?.content;
            if (Array.isArray(content)) {
                for (const block of content) {
                    if (block.type === "tool_use" && block.name === "Bash") {
                        commands.add(block.id);
                    } else if (block.type === "tool_result") {
                        commands.delete(block.tool_use_id);
                    }
                }
            }
        } else if ((agent === "claude" && type === "result") || (agent === "agy" && data)) {
            completed = agent === "claude" ? data.subtype === "success" && data.is_error !== true : data.status === "SUCCESS";
            failed = !completed;
            const answer = agent === "claude" ? data.result : data.response;
            if (failed) {
                const message = data.error?.message ?? data.error ?? answer ?? data.status;
                noteError(typeof message === "string" ? message : JSON.stringify(message ?? ""));
            } else if (typeof answer === "string") {
                hasContent = !!answer.trim();
            }
        } else if (agent !== "claude" || type !== "system" || data.subtype !== "init") {
            return;
        }
        state.hasActiveChildCommand = commands.size > 0;
        state.lastValidEventAt = Date.now();
        const session = agent === "codex" ? data.thread_id : agent === "claude" ? data.session_id : data.conversation_id;
        const model = data.model ?? (type === "assistant" ? data.message?.model : null);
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

    return {
        reported,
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
                    event(line);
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
                noteError(line);
            }
        },
        /**
         * 核对原生终态、退出码和续接会话
         * @param exitCode 真实退出码
         * @param resumeId 指定续接的会话标识
         */
        finish(exitCode: number | null, resumeId?: string): EndStatus {
            noteError(stderrLine + stderrDecoder.decode());
            if (pending) {
                event(pending + decoder.decode());
            }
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
 * 拉起一个受管调用，退出后交回进程归属、日志位置和原生回执
 * @param options 调用参数和父控信号
 */
export async function runSupervised(options: RunOptions) {
    const {agent, stateRoot, slug, signal, gateSignal, timeoutMs = 300_000, idleMs = timeoutMs} = options;
    const start = Date.now();
    const state = {lastOutputAt: start, lastValidEventAt: start, hasActiveChildCommand: false, hardDeadlineAt: start + timeoutMs};
    const output = observeOutput(agent, state);
    /**
     * 检查本次调用是否需要停步
     */
    const check = () => checkWatchdog(state, Date.now(), idleMs, signal, gateSignal);
    let stop = check();
    /**
     * 仅在等待人工答复时返回关口状态
     */
    const gate = () => stop === "gate_pending" ? "gate_pending" as const : null;
    const dir = join(projectStateDir(stateRoot, slug), "logs");
    mkdirSync(dir, {recursive: true});
    const prefix = join(dir, newId());
    const stdoutPath = `${prefix}.stdout.log`;
    const stderrPath = `${prefix}.stderr.log`;
    const out = openSync(stdoutPath, "wx", 0o600);
    const err = openSync(stderrPath, "wx", 0o600);
    try {
        const env = agent === "codex" ? codexChildEnv() : runtimeBinEnv();
        if (agent === "claude") {
            delete env.CLAUDECODE;
            delete env.CLAUDE_CODE_ENTRYPOINT;
        }
        env[SUPERVISED_JOB_ID_ENV] = options.jobId;
        env[SESSION_KIND_ENV] = "spawned";
        let child;
        if (!stop) {
            try {
                child = Bun.spawn(argv(options), {cwd: options.repoRoot, env, detached: process.platform !== "win32",
                    stdin: Buffer.from(agent === "agy" ? "" : options.prompt), stdout: "pipe", stderr: "pipe"});
            } catch (error) {
                writeSync(err, String(error));
            }
        }
        if (!child) {
            const status: EndStatus = !stop ? "unavailable" : stop === "timeout" ? "timeout" : "interrupted";
            return {status, jobStatus: gate(), pid: null, pgid: null, exitCode: null, finishedAt: utcNow(),
                stdoutPath, stderrPath, ...output.reported, escapedDescendants: [] as number[]};
        }
        const pid = child.pid;
        const pgid = process.platform === "win32" ? null : pid;
        const marker = `${SUPERVISED_JOB_ID_ENV}=${options.jobId}`;
        /**
         * 回收本次调用的进程组和脱组后代
         */
        const terminate = () => terminateProcessTree(pid, pgid, options.graceMs, marker);
        let cleanup: ReturnType<typeof terminate> | undefined;
        /**
         * 按首次停步原因启动一次回收
         */
        const tick = () => {
            stop ??= check();
            if (stop) {
                cleanup ??= terminate();
            }
        };
        const deadline = setTimeout(() => {
            stop ??= "timeout";
            tick();
        }, state.hardDeadlineAt - Date.now());
        // AGY 退出时才交回 JSON，空闲时从进程树确认仍在运行的命令
        /**
         * 结合仍在执行的子命令判断空闲超时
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
        const stdoutPump = drainStreamWithTimeout(child.stdout, (chunk) => {
            state.lastOutputAt = Date.now();
            writeSync(out, chunk);
            output.receive(chunk);
        }, options.drainTimeoutMs, exited);
        const stderrPump = drainStreamWithTimeout(child.stderr, (chunk) => {
            state.lastOutputAt = Date.now();
            writeSync(err, chunk);
            output.receiveError(chunk);
        }, options.drainTimeoutMs, exited);
        try {
            await Promise.all([exited, stdoutPump, stderrPump,
                withSqliteBusyRetry(() => options.onStart?.({pid, pgid, stdoutPath, stderrPath}))]);
        } finally {
            // 组长退出后仍可能有后代持管，回收完成再撤销监听
            await (cleanup ??= terminate()).finally(() => {
                signal?.removeEventListener("abort", tick);
                gateSignal?.removeEventListener("abort", tick);
            });
            await Promise.allSettled([exited, stdoutPump, stderrPump]);
        }
        const status = output.finish(child.exitCode, options.resumeSessionId);
        return {status: stop === "gate_pending" ? "interrupted" : stop ?? status, jobStatus: gate(),
            pid, pgid, exitCode: child.exitCode, finishedAt: await exited, stdoutPath, stderrPath, ...output.reported, ...await cleanup};
    } finally {
        closeSync(out);
        closeSync(err);
    }
}
