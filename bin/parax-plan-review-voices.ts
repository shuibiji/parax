#!/usr/bin/env bun
/**
 * @fileoverview 运行 standalone Plan Review 的封闭证据双声复核
 */

import {mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {getConfigValue} from "./parax-config.ts";

// 双声复核允许使用的推理深度
const REASONING_EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh"] as const;
// 默认无进展超时
const DEFAULT_IDLE_TIMEOUT_MS = 300_000;
// 错误输出保留的最大字符数
const STDERR_TAIL_CAP = 1_000;
// Claude 流中能证明模型仍在生成的事件
const CLAUDE_MODEL_EVENTS = new Set([
    "message_start",
    "content_block_start",
    "content_block_delta",
    "content_block_stop",
    "message_delta",
    "message_stop",
]);
// Codex 流中不属于工具调用的模型输出项
const CODEX_MODEL_ITEMS = new Set(["reasoning", "agent_message"]);
// Codex 关闭的本地、网络和代理能力
const CODEX_DISABLED_FEATURES = [
    "apps",
    "auth_elicitation",
    "browser_use",
    "browser_use_external",
    "browser_use_full_cdp_access",
    "computer_use",
    "hooks",
    "image_generation",
    "multi_agent",
    "recommended_plugins",
    "remote_plugin",
    "shell_tool",
    "skill_search",
    "sleep_tool",
    "unified_exec",
    "view_image",
] as const;

// 复核器标准状态
const REVIEWER_STATUS = {
    OK: "ok",
    TIMEOUT: "timeout",
    FAILED: "failed",
    NO_CONTENT: "no_content",
    TOOL_VIOLATION: "tool_violation",
    UNAVAILABLE: "unavailable",
    DISABLED: "disabled",
} as const;

type ReviewerStatus = (typeof REVIEWER_STATUS)[keyof typeof REVIEWER_STATUS];
type ReviewerKind = "claude" | "codex";
// 允许作为当前主会话的宿主
const RUNNER_HOSTS = ["claude", "codex"] as const;
type RunnerHost = (typeof RUNNER_HOSTS)[number];
type SpawnedProcess = ReturnType<typeof Bun.spawn>;

/**
 * 单次复核的标准化结果
 */
interface ReviewerResult {
    status: ReviewerStatus;
    agent_text: string;
    reason: string;
    model_events: number;
    tool_events: number;
    assistant_messages: number;
    exit_code: number | null;
    stderr_tail: string | null;
}

/**
 * 事件流解析期间保留的最小状态
 */
interface StreamState {
    modelEvents: number;
    toolEvents: number;
    assistantIds: Set<string>;
    anonymousAssistantMessages: number;
    completed: boolean;
    successful: boolean;
    finalText: string;
}

/**
 * 单行事件解析结果
 */
interface ParsedEvent {
    modelProgress: boolean;
}

/**
 * 正在运行的子进程集合
 */
const activeProcesses = new Set<SpawnedProcess>();
// 运行器收到的外部终止信号
let interruptedSignal: NodeJS.Signals | null = null;

/**
 * 返回去除嵌套会话标记的 Claude 子进程环境
 * @returns 保留当前认证和路由的环境变量
 */
function claudeChildEnv(): Record<string, string | undefined> {
    const env = {...process.env};
    delete env["CLAUDECODE"];
    delete env["CLAUDE_CODE_ENTRYPOINT"];
    return env;
}

/**
 * 返回只保留首选接口密钥的 Codex 子进程环境
 * @returns 保留当前认证和路由的环境变量
 */
function codexChildEnv(): Record<string, string | undefined> {
    const env = {...process.env};
    const apiKey = (env["CODEX_API_KEY"] ?? "").trim()
        || (env["OPENAI_API_KEY"] ?? "").trim();
    delete env["CODEX_API_KEY"];
    delete env["OPENAI_API_KEY"];
    if (apiKey) {
        env["CODEX_API_KEY"] = apiKey;
    }
    return env;
}

/**
 * 创建空白的事件流状态
 * @returns 单次复核的初始状态
 */
function initialStreamState(): StreamState {
    return {
        modelEvents: 0,
        toolEvents: 0,
        assistantIds: new Set<string>(),
        anonymousAssistantMessages: 0,
        completed: false,
        successful: false,
        finalText: "",
    };
}

/**
 * 统计不同的完整模型回答
 * @param state 当前事件流状态
 * @returns 完整模型回答数量
 */
function assistantMessageCount(state: StreamState): number {
    return state.assistantIds.size + state.anonymousAssistantMessages;
}

/**
 * 识别 Claude 完整消息中的工具调用
 * @param content 消息内容块
 * @returns 工具调用数量
 */
function claudeToolCount(content: unknown): number {
    if (!Array.isArray(content)) {
        return 0;
    }
    return content.filter((block) => {
        if (!block || typeof block !== "object") {
            return false;
        }
        const type = (block as Record<string, unknown>)["type"];
        return type === "tool_use" || type === "server_tool_use";
    }).length;
}

/**
 * 解析一条 Claude 流事件
 * @param event 原始事件
 * @param state 当前事件流状态
 * @returns 是否出现可归属模型的生成进展
 */
function parseClaudeEvent(event: Record<string, unknown>, state: StreamState): ParsedEvent {
    if (event["type"] === "stream_event") {
        const nested = event["event"] as Record<string, unknown> | undefined;
        const eventType = nested?.["type"];
        if (typeof eventType !== "string" || !CLAUDE_MODEL_EVENTS.has(eventType)) {
            return {modelProgress: false};
        }
        if (eventType === "content_block_start") {
            const contentBlock = nested?.["content_block"] as Record<string, unknown> | undefined;
            if (contentBlock?.["type"] === "tool_use" || contentBlock?.["type"] === "server_tool_use") {
                state.toolEvents += 1;
            }
        }
        if (eventType === "content_block_delta") {
            const delta = nested?.["delta"] as Record<string, unknown> | undefined;
            if (delta?.["type"] === "input_json_delta") {
                state.toolEvents += 1;
            }
        }
        state.modelEvents += 1;
        return {modelProgress: true};
    }
    if (event["type"] === "assistant") {
        const message = event["message"] as Record<string, unknown> | undefined;
        const id = message?.["id"];
        if (typeof id === "string" && id.length > 0) {
            state.assistantIds.add(id);
        } else {
            state.anonymousAssistantMessages += 1;
        }
        state.toolEvents += claudeToolCount(message?.["content"]);
        state.modelEvents += 1;
        return {modelProgress: true};
    }
    if (event["type"] === "result") {
        state.completed = true;
        state.successful = event["subtype"] === "success" && event["is_error"] !== true;
        if (typeof event["result"] === "string") {
            state.finalText = event["result"].trim();
        }
    }
    return {modelProgress: false};
}

/**
 * 解析一条 Codex 流事件
 * @param event 原始事件
 * @param state 当前事件流状态
 * @returns 是否出现可归属模型的生成进展
 */
function parseCodexEvent(event: Record<string, unknown>, state: StreamState): ParsedEvent {
    const eventType = event["type"];
    if (eventType === "turn.completed") {
        state.completed = true;
        state.successful = true;
        return {modelProgress: false};
    }
    if (eventType === "turn.failed" || eventType === "error") {
        state.completed = true;
        state.successful = false;
        return {modelProgress: false};
    }
    if (eventType !== "item.started" && eventType !== "item.updated" && eventType !== "item.completed") {
        return {modelProgress: false};
    }
    const item = event["item"] as Record<string, unknown> | undefined;
    const itemType = item?.["type"];
    if (typeof itemType !== "string") {
        return {modelProgress: false};
    }
    if (!CODEX_MODEL_ITEMS.has(itemType)) {
        state.toolEvents += 1;
        return {modelProgress: false};
    }
    state.modelEvents += 1;
    if (eventType === "item.completed" && itemType === "agent_message") {
        const text = item?.["text"];
        if (typeof text === "string" && text.trim()) {
            state.anonymousAssistantMessages += 1;
            state.finalText = state.finalText
                ? `${state.finalText}\n${text.trim()}`
                : text.trim();
        }
    }
    return {modelProgress: true};
}

/**
 * 向独立进程组发送终止信号
 * @param proc 目标子进程
 * @param signal 终止信号
 */
function signalProcessTree(proc: SpawnedProcess, signal: NodeJS.Signals): void {
    try {
        if (process.platform !== "win32") {
            process.kill(-proc.pid, signal);
        } else {
            proc.kill(signal);
        }
    } catch {
        try {
            proc.kill(signal);
        } catch {
            // 进程已经退出
        }
    }
}

/**
 * 强制终止子进程及其后代
 * @param proc 目标子进程
 */
function terminateProcessTree(proc: SpawnedProcess): void {
    signalProcessTree(proc, "SIGKILL");
}

/**
 * 按行读取事件流并只保留可解析事件
 * @param stream 标准输出流
 * @param onEvent 事件处理函数
 */
async function consumeEvents(
    stream: ReadableStream<Uint8Array>,
    onEvent: (event: Record<string, unknown>) => void,
): Promise<void> {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let pending = "";
    while (true) {
        const {done, value} = await reader.read();
        pending += decoder.decode(value, {stream: !done});
        let newline = pending.indexOf("\n");
        while (newline >= 0) {
            const line = pending.slice(0, newline).trim();
            pending = pending.slice(newline + 1);
            if (line) {
                try {
                    onEvent(JSON.parse(line) as Record<string, unknown>);
                } catch {
                    // 普通日志和损坏行不属于模型进展
                }
            }
            newline = pending.indexOf("\n");
        }
        if (done) {
            break;
        }
    }
    const finalLine = pending.trim();
    if (finalLine) {
        try {
            onEvent(JSON.parse(finalLine) as Record<string, unknown>);
        } catch {
            // 普通日志和损坏行不属于模型进展
        }
    }
}

/**
 * 读取并限制错误输出尾部
 * @param stream 标准错误流
 * @returns 错误输出尾部或空值
 */
async function stderrTail(stream: ReadableStream<Uint8Array>): Promise<string | null> {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let tail = "";
    while (true) {
        const {done, value} = await reader.read();
        tail = `${tail}${decoder.decode(value, {stream: !done})}`.slice(-STDERR_TAIL_CAP);
        if (done) {
            break;
        }
    }
    return tail.trim() || null;
}

/**
 * 把事件流状态转换为最终复核结果
 * @param state 事件流状态
 * @param exitCode 进程退出码
 * @param stderr 错误输出尾部
 * @param timedOut 是否因无进展终止
 * @returns 标准化复核结果
 */
function reviewerResult(
    state: StreamState,
    exitCode: number | null,
    stderr: string | null,
    timedOut: boolean,
): ReviewerResult {
    const messages = assistantMessageCount(state);
    let status: ReviewerStatus;
    let reason: string;
    if (timedOut) {
        status = REVIEWER_STATUS.TIMEOUT;
        reason = "reviewer produced no model progress before the inactivity deadline";
    } else if (state.toolEvents > 0) {
        status = REVIEWER_STATUS.TOOL_VIOLATION;
        reason = "reviewer emitted a forbidden tool event";
    } else if (exitCode !== 0 || !state.completed || !state.successful) {
        status = REVIEWER_STATUS.FAILED;
        reason = "reviewer process did not complete successfully";
    } else if (!state.finalText) {
        status = REVIEWER_STATUS.NO_CONTENT;
        reason = "reviewer completed without final review text";
    } else if (messages !== 1) {
        status = REVIEWER_STATUS.FAILED;
        reason = `reviewer returned ${messages} complete answers instead of one`;
    } else {
        status = REVIEWER_STATUS.OK;
        reason = REVIEWER_STATUS.OK;
    }
    return {
        status,
        agent_text: status === REVIEWER_STATUS.OK ? state.finalText : "",
        reason,
        model_events: state.modelEvents,
        tool_events: state.toolEvents,
        assistant_messages: messages,
        exit_code: exitCode,
        stderr_tail: stderr,
    };
}

/**
 * 运行一个带无进展计时的流式复核进程
 * @param kind 复核器类型
 * @param argv 完整命令参数
 * @param prompt 封闭证据输入
 * @param cwd 隔离工作目录
 * @param env 子进程环境
 * @param idleTimeoutMs 无进展超时
 * @returns 标准化复核结果
 */
async function runReviewer(
    kind: ReviewerKind,
    argv: string[],
    prompt: Buffer,
    cwd: string,
    env: Record<string, string | undefined>,
    idleTimeoutMs: number,
): Promise<ReviewerResult> {
    const state = initialStreamState();
    let proc: SpawnedProcess;
    try {
        proc = Bun.spawn(argv, {
            cwd,
            env,
            stdin: prompt,
            stdout: "pipe",
            stderr: "pipe",
            detached: process.platform !== "win32",
        });
    } catch (error) {
        return {
            status: REVIEWER_STATUS.UNAVAILABLE,
            agent_text: "",
            reason: `reviewer spawn failed: ${(error as Error).message}`,
            model_events: 0,
            tool_events: 0,
            assistant_messages: 0,
            exit_code: null,
            stderr_tail: null,
        };
    }
    activeProcesses.add(proc);
    let timedOut = false;
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    const expire = (): void => {
        timedOut = true;
        terminateProcessTree(proc);
    };
    const resetIdleTimer = (): void => {
        if (idleTimer) {
            clearTimeout(idleTimer);
        }
        idleTimer = setTimeout(expire, idleTimeoutMs);
    };
    resetIdleTimer();
    const parser = kind === "claude" ? parseClaudeEvent : parseCodexEvent;
    const outputTask = consumeEvents(proc.stdout as ReadableStream<Uint8Array>, (event) => {
        if (parser(event, state).modelProgress) {
            resetIdleTimer();
        }
    });
    const errorTask = stderrTail(proc.stderr as ReadableStream<Uint8Array>);
    const exitCode = await proc.exited;
    if (idleTimer) {
        clearTimeout(idleTimer);
    }
    await outputTask;
    const stderr = await errorTask;
    activeProcesses.delete(proc);
    return reviewerResult(state, exitCode, stderr, timedOut);
}

/**
 * 构建禁用全部工具的 Claude 命令
 * @param effort 推理深度
 * @returns Claude 命令参数
 */
function claudeArgv(effort: string): string[] {
    return [
        process.env["PARAX_CLAUDE_BIN"] || "claude",
        "--safe-mode",
        "--tools",
        "",
        "--strict-mcp-config",
        "--mcp-config",
        '{"mcpServers":{}}',
        "--disable-slash-commands",
        "--no-session-persistence",
        "--permission-mode",
        "dontAsk",
        "--permission-prompts",
        "none",
        "--effort",
        effort,
        "--output-format",
        "stream-json",
        "--input-format",
        "text",
        "--include-partial-messages",
        "--verbose",
        "-p",
    ];
}

/**
 * 构建隔离仓库和外部能力的 Codex 命令
 * @param effort 推理深度
 * @param cwd 空白工作目录
 * @returns Codex 命令参数
 */
function codexArgv(effort: string, cwd: string): string[] {
    const featureFlags = CODEX_DISABLED_FEATURES.flatMap((feature) => ["--disable", feature]);
    return [
        process.env["PARAX_CODEX_BIN"] || "codex",
        "exec",
        "-",
        "-C",
        cwd,
        "-s",
        "read-only",
        "--skip-git-repo-check",
        "--ephemeral",
        "--ignore-rules",
        ...featureFlags,
        "--enable",
        "skip_host_skill_discovery",
        "-c",
        `model_reasoning_effort="${effort}"`,
        "-c",
        "tools.web_search=false",
        "-c",
        "mcp_servers={}",
        "--json",
    ];
}

/**
 * 返回未运行 Codex 时的标准结果
 * @returns 禁用状态
 */
function disabledCodexResult(): ReviewerResult {
    return {
        status: REVIEWER_STATUS.DISABLED,
        agent_text: "",
        reason: "codex_reviews disabled",
        model_events: 0,
        tool_events: 0,
        assistant_messages: 0,
        exit_code: null,
        stderr_tail: null,
    };
}

/**
 * 返回 Codex 主会话不能自我复核时的标准结果
 * @returns 不可用状态
 */
function currentHostCodexResult(): ReviewerResult {
    return {
        status: REVIEWER_STATUS.UNAVAILABLE,
        agent_text: "",
        reason: "current Codex host cannot review itself",
        model_events: 0,
        tool_events: 0,
        assistant_messages: 0,
        exit_code: null,
        stderr_tail: null,
    };
}

/**
 * 根据可用结果选择 Outside Voice 来源
 * @param claude Claude 结果
 * @param codex Codex 结果
 * @returns 运行时来源
 */
function resultSource(claude: ReviewerResult, codex: ReviewerResult): string {
    const claudeUsable = claude.status === REVIEWER_STATUS.OK;
    const codexUsable = codex.status === REVIEWER_STATUS.OK;
    if (claudeUsable && codexUsable) {
        return "codex+subagent";
    }
    if (claudeUsable) {
        return "subagent-only";
    }
    if (codexUsable) {
        return "codex-only";
    }
    return "unavailable";
}

/**
 * 读取有效的无进展超时
 * @returns 正整数毫秒值
 */
function idleTimeout(): number {
    const value = Number(process.env["PARAX_PLAN_REVIEW_IDLE_TIMEOUT_MS"]);
    return Number.isFinite(value) && value > 0 ? value : DEFAULT_IDLE_TIMEOUT_MS;
}

/**
 * 运行 Claude 后再运行 Codex 并输出统一结果
 * @param effort 推理深度
 * @param prompt 封闭证据输入
 * @param host 当前主会话宿主
 * @returns 命令退出码
 */
async function runOutsideVoices(
    effort: string,
    prompt: Buffer,
    host: RunnerHost,
): Promise<number> {
    const isolatedRoot = mkdtempSync(join(tmpdir(), "parax-plan-review-voices-"));
    try {
        const timeoutMs = idleTimeout();
        const claude = await runReviewer(
            "claude",
            claudeArgv(effort),
            prompt,
            isolatedRoot,
            claudeChildEnv(),
            timeoutMs,
        );
        if (interruptedSignal) {
            return interruptedSignal === "SIGINT" ? 130 : 143;
        }
        const codexDisabled = getConfigValue("codex_reviews") === "disabled"
            && process.env["PARAX_CODEX_EXPLICIT"] !== "1";
        const codex = host === "codex"
            ? currentHostCodexResult()
            : codexDisabled
                ? disabledCodexResult()
                : await runReviewer(
                    "codex",
                    codexArgv(effort, isolatedRoot),
                    prompt,
                    isolatedRoot,
                    codexChildEnv(),
                    timeoutMs,
                );
        if (interruptedSignal) {
            return interruptedSignal === "SIGINT" ? 130 : 143;
        }
        process.stdout.write(`${JSON.stringify({
            status: "completed",
            source: resultSource(claude, codex),
            prompt_bytes: prompt.byteLength,
            claude,
            codex,
        })}\n`);
        return 0;
    } finally {
        rmSync(isolatedRoot, {recursive: true, force: true});
    }
}

/**
 * 记录外部信号并终止全部复核进程
 * @param signal 收到的终止信号
 */
function terminateActiveProcesses(signal: NodeJS.Signals): void {
    interruptedSignal = signal;
    for (const proc of activeProcesses) {
        terminateProcessTree(proc);
    }
}

/**
 * 运行命令行入口
 * @returns 命令退出码
 */
async function main(): Promise<number> {
    const [effort = "high", host = "claude", ...extra] = process.argv.slice(2);
    if (
        extra.length > 0
        || !(REASONING_EFFORTS as readonly string[]).includes(effort)
        || !(RUNNER_HOSTS as readonly string[]).includes(host)
    ) {
        process.stderr.write(
            "Usage: parax-plan-review-voices.ts [none|minimal|low|medium|high|xhigh] [claude|codex]\n",
        );
        return 2;
    }
    const prompt = Buffer.from(await Bun.stdin.arrayBuffer());
    if (prompt.byteLength === 0) {
        process.stderr.write("Plan Review outside-voice prompt must not be empty\n");
        return 2;
    }
    return runOutsideVoices(effort, prompt, host as RunnerHost);
}

process.once("SIGTERM", () => {
    terminateActiveProcesses("SIGTERM");
});
process.once("SIGINT", () => {
    terminateActiveProcesses("SIGINT");
});

if (import.meta.main) {
    process.exitCode = await main();
}
