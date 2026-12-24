/**
 * @fileoverview 监督受管命令，保存日志和回执，探测并回收进程树
 */
import {closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, writeSync} from "node:fs";
import {join} from "node:path";
import {type AgentName, authFailureReason, runtimeBinEnv} from "../agents/driver";
import {codexChildEnv} from "../agents/codex";
import {BROWSER_REPO_ROOT_ENV} from "../browser/browser-state.ts";
import {PARAX_ENV} from "../config/settings";
import {SUPERVISED_JOB_ID_ENV} from "../recovery/recovery";
import {newId, projectStateDir, utcNow, withSqliteBusyRetry} from "../db";
import {SESSION_KIND_ENV} from "../platform/question-fallback";
import {listJobRuns} from "./runtime-store";
import {
    JOB_STATUS, LOG_TAIL_BYTES, RUN_STATUS, runLogPath, TERMINATE_GRACE_MS, type ProcessLivenessProbe, type RunStatus,
} from "./runtime-types";

export {SUPERVISED_JOB_ID_ENV};

/**
 * 读取 Linux 进程状态和组号，跳过带空格或括号的进程名
 * @param pid 进程号
 */
function linuxStat(pid: number) {
    try {
        const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
        const [state, , group] = stat.slice(stat.lastIndexOf(")") + 2).split(" ", 3);
        return {alive: state !== "Z" && state !== "X", group: Number(group)};
    } catch {
        return null;
    }
}

/**
 * 向进程或进程组发信号，区分无权限和目标已退出
 * @param target 正数为进程号，负数为进程组号
 * @param signal 信号名，零表示探活
 */
function send(target: number, signal: NodeJS.Signals | 0) {
    try {
        process.kill(target, signal);
        return true;
    } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ESRCH" || (signal === 0 && code === "EPERM")) {
            return code === "EPERM";
        }
        throw error;
    }
}

/**
 * 判断进程或同组成员是否仍在运行
 * @param pid 受管进程号
 * @param processGroupId 独立进程组号
 */
export const isProcessAlive: ProcessLivenessProbe = (pid, processGroupId) => {
    const linux = process.platform === "linux";
    if (pid > 0 && send(pid, 0) && (!linux || linuxStat(pid)?.alive !== false)) {
        return true;
    }
    if (!processGroupId || process.platform === "win32" || !send(-processGroupId, 0)) {
        return false;
    }
    // 组长已退，排除只剩僵尸的进程组
    return !linux || readdirSync("/proc").some((name) => {
        const stat = Number(name) ? linuxStat(Number(name)) : null;
        return stat?.group === processGroupId && stat.alive;
    });
};

/**
 * 在父进程退出前记下后代，便于回收后核对已另建进程组的成员
 * @param pid 受管进程号
 * @param known 本次调用已见的后代进程号
 */
async function collectDescendants(pid: number, known: Set<number>) {
    if (process.platform === "linux") {
        const pending = [pid];
        for (const parent of pending) {
            const tasks = `/proc/${parent}/task`;
            try {
                for (const tid of readdirSync(tasks)) {
                    const children = readFileSync(`${tasks}/${tid}/children`, "utf8").trim();
                    if (children) {
                        pending.push(...children.split(" ").map(Number));
                    }
                }
            } catch {
                // 进程或线程已退出，保留此前观察到的后代
            }
        }
        for (const child of pending.slice(1)) {
            known.add(child);
        }
        return;
    }
    const command = process.platform === "win32"
        ? ["powershell.exe", "-NoProfile", "-Command", 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId)" }']
        : ["ps", "-A", "-o", "pid=,ppid="];
    const child = Bun.spawn(command, {stdout: "pipe", stderr: "ignore"});
    const children = new Map<number, number[]>();
    for (const line of (await new Response(child.stdout).text()).trim().split("\n")) {
        const [id, parent] = line.trim().split(/\s+/).map(Number);
        if (id && parent) {
            const siblings = children.get(parent) ?? [];
            siblings.push(id);
            children.set(parent, siblings);
        }
    }
    const pending = [pid];
    for (const parent of pending) {
        for (const id of children.get(parent) ?? []) {
            known.add(id);
            pending.push(id);
        }
    }
}

/**
 * 按继承的受管标记找回组长退出前已脱组的进程
 * @param pid 本次调用的组长进程号
 * @param marker 受管任务环境变量的完整键值对
 * @param known 已记录的后代进程号
 */
async function collectDetached(pid: number, marker: string, known: Set<number>) {
    if (process.platform === "linux") {
        for (const id of readdirSync("/proc").map(Number)) {
            if (!(id > pid) || known.has(id)) {
                continue;
            }
            const stat = linuxStat(id);
            if (!stat?.alive || stat.group <= pid) {
                continue;
            }
            try {
                if (readFileSync(`/proc/${id}/environ`, "utf8").split("\0").includes(marker)) {
                    known.add(id);
                }
            } catch {
                // 进程刚退出或环境不可读时保留已有归属记录
            }
        }
        return;
    }
    const list = Bun.spawn(["ps", "-A", "-o", "pid=,pgid="], {stdout: "pipe", stderr: "ignore"});
    const ids = (await new Response(list.stdout).text()).trim().split("\n").map(line => line.trim().split(/\s+/).map(Number))
        .filter(([id, group]) => id! > pid && group! > pid).map(([id]) => id);
    if (ids.length) {
        const ps = Bun.spawn(["ps", "eww", "-p", ids.join(","), "-o", "pid=,command="], {stdout: "pipe", stderr: "ignore"});
        for (const line of (await new Response(ps.stdout).text()).trim().split("\n")) {
            const fields = line.trim().split(/\s+/);
            if (fields.includes(marker)) {
                known.add(Number(fields[0]));
            }
        }
    }
}

/**
 * 回收受管进程树，返回仍存活的后代供父控阻止并发重写
 * @param pid 受管进程号
 * @param processGroupId 独立进程组号
 * @param graceMs 允许进程自行退出的毫秒数
 * @param marker 受管任务环境变量的完整键值对
 */
export async function terminateProcessTree(pid: number, processGroupId?: number | null, graceMs = TERMINATE_GRACE_MS, marker?: string) {
    const descendants = new Set<number>();
    if (process.platform === "win32") {
        // Windows 保留父进程号，组长先退出时仍可逐棵回收子树
        await collectDescendants(pid, descendants);
        for (const id of [pid, ...descendants]) {
            if (isProcessAlive(id)) {
                await Bun.spawn(["taskkill", "/PID", String(id), "/T", "/F"], {stdout: "ignore", stderr: "ignore"}).exited;
            }
        }
    } else if (isProcessAlive(pid, processGroupId)) {
        await collectDescendants(pid, descendants);
        const target = processGroupId ? -processGroupId : pid;
        send(target, "SIGTERM");
        const deadline = Date.now() + graceMs;
        while (isProcessAlive(pid, processGroupId)) {
            const remaining = deadline - Date.now();
            if (remaining <= 0) {
                send(target, "SIGKILL");
                await Bun.sleep(10);
                break;
            }
            await Bun.sleep(Math.min(50, remaining));
        }
    }
    if (marker && process.platform !== "win32") {
        await collectDetached(pid, marker, descendants);
    }
    return {escapedDescendants: [...descendants].filter((id) => isProcessAlive(id))};
}

/**
 * 立即泵读字节，进程退出后才开始计算排空时限
 * @param stream 标准输出或错误流
 * @param onChunk 每批字节的写入操作
 * @param timeoutMs 退出后最多等待的毫秒数
 * @param exited 受管进程的退出通知，省略时直接排空
 */
export async function drainStreamWithTimeout(stream: ReadableStream<Uint8Array>, onChunk: (chunk: Uint8Array) => void,
    timeoutMs = 2000, exited: Promise<unknown> = Promise.resolve()) {
    const reader = stream.getReader();
    const readLoop = (async () => {
        while (true) {
            const {done, value} = await reader.read();
            if (done) {
                return true;
            }
            onChunk(value);
        }
    })();
    if (!await Promise.race([readLoop, exited.then(() => Bun.sleep(timeoutMs))])) {
        await reader.cancel();
    }
}

type EndStatus = Exclude<RunStatus, typeof RUN_STATUS.STARTING | typeof RUN_STATUS.RUNNING>;
export type ProcessOwner = Partial<Pick<SupervisedResult, "pid" | "processGroupId">>;
export interface SupervisedResult {
    status: EndStatus;
    jobStatus: typeof JOB_STATUS.GATE_PENDING | null;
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
 * 读取日志末尾指定字节，路径或文件缺失时返回空串
 * @param path 日志路径
 * @param maxBytes 最多读取的字节数
 */
export async function readLogTail(path?: string | null, maxBytes = LOG_TAIL_BYTES): Promise<string> {
    if (!path || !existsSync(path)) {
        return "";
    }
    const file = Bun.file(path);
    return file.slice(Math.max(0, file.size - maxBytes)).text();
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
        if (diagnostic === RUN_STATUS.AUTH_FAILED || authFailureReason(error) || /authentication_error|auth_failed/i.test(error)) {
            diagnostic = RUN_STATUS.AUTH_FAILED;
        } else if (diagnostic === RUN_STATUS.QUOTA_EXCEEDED
            || /insufficient_quota|quota[ _-]exceeded|exceeded your (?:current )?quota|usage limit reached/i.test(error)) {
            diagnostic = RUN_STATUS.QUOTA_EXCEEDED;
        } else if (diagnostic === RUN_STATUS.RATE_LIMITED || /rate[ _-]limit|too many requests|\b429\b/i.test(error)) {
            diagnostic = RUN_STATUS.RATE_LIMITED;
        } else if (NETWORK_ERROR.test(error)) {
            diagnostic = RUN_STATUS.NETWORK_ERROR;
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
                return diagnostic ?? (empty ? RUN_STATUS.NO_CONTENT : RUN_STATUS.FAILED);
            }
            if (resumeId && reported.cliSessionId !== resumeId) {
                return RUN_STATUS.FAILED;
            }
            return hasContent ? RUN_STATUS.OK : RUN_STATUS.NO_CONTENT;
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
    env[PARAX_ENV.PROJECT_SLUG] = options.slug;
    delete env[BROWSER_REPO_ROOT_ENV];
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
    const run = listJobRuns(stateRoot, options.jobId).findLast(row => row.status === RUN_STATUS.STARTING);
    const runId = run?.id ?? newId();
    const stdoutPath = runLogPath(dir, runId, "stdout");
    const stderrPath = runLogPath(dir, runId, "stderr");
    const out = openSync(stdoutPath, "wx", 0o600);
    let err: number | undefined;
    try {
        err = openSync(stderrPath, "wx", 0o600);
        const child = spawnTool(options, initialStop, err);
        if (!child) {
            let startStatus: EndStatus = RUN_STATUS.UNAVAILABLE;
            if (initialStop === "timeout") {
                startStatus = RUN_STATUS.TIMEOUT;
            } else if (initialStop) {
                startStatus = RUN_STATUS.INTERRUPTED;
            }
            const jobStatus = initialStop === "gate_pending" ? JOB_STATUS.GATE_PENDING : null;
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
        return {status: stop === "gate_pending" ? RUN_STATUS.INTERRUPTED : stop ?? status,
            jobStatus: stop === "gate_pending" ? JOB_STATUS.GATE_PENDING : null,
            pid, processGroupId, exitCode: child.exitCode, finishedAt: await exited, stdoutPath, stderrPath, ...output.reported, ...cleanup};
    } finally {
        closeSync(out);
        if (err !== undefined) {
            closeSync(err);
        }
    }
}
