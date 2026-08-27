/**
 * @fileoverview 通过 Claude Agent SDK 执行隔离的 Skill 行为测试
 */
import {
    query,
    type SDKMessage,
    type SDKAssistantMessage,
    type SDKResultMessage,
    type SDKSystemMessage,
    type PermissionMode,
    type SettingSource,
    type Options,
    type CanUseTool,
    type McpServerConfig,
} from "@anthropic-ai/claude-agent-sdk";
import {hermeticChildEnv} from "./hermetic-env.ts";
import {resolveClaudeBinary} from "./claude-bin.ts";
import {modelRouteMismatch, reportedAssistantModels, reportedTopLevelModel} from "./model-reporting.ts";

export interface AgentSdkToolCall {
    tool: string;
    input: Record<string, unknown>;
}

export interface AgentSdkResult {
    // 原始 SDK 事件流
    events: SDKMessage[];
    assistantTurns: SDKAssistantMessage[];
    toolCalls: AgentSdkToolCall[];
    // 所有助手文本块
    output: string;
    // SDK 终止原因
    exitReason: string;
    turnsUsed: number;
    durationMs: number;
    costUsd: number;
    // 父级助手响应模型
    model: string;
    // 所有助手响应模型
    responseModels?: string[];
    // SDK 报告的 Claude Code 版本
    claudeCodeVersion: string;
    // 实际使用的二进制路径
    resolvedBinaryPath: string;
}

// 可由单元测试替换的查询实现
export type QueryProvider = typeof query;

/**
 * 系统提示词的三种形态:
 *  - `""`  → 整个略过(SDK 默认无系统提示词)
 *  - 非空字符串 → **替换**默认值(慎用)
 *  - `{type:"preset", preset:"claude_code", append?}` → 用 Claude Code 的默认值,可追加
 */
export type SystemPromptOption =
    | string
    | {type: "preset"; preset: "claude_code"; append?: string};

export interface RunAgentSdkOptions {
    systemPrompt: SystemPromptOption;
    userPrompt: string;
    workingDirectory: string;
    // 分段指针解析使用的运行时根目录
    runtimeRoot: string;
    model?: string;
    maxTurns?: number;
    // SDK 查询超时
    timeoutMs?: number;
    allowedTools?: string[];
    disallowedTools?: string[];
    permissionMode?: PermissionMode;
    settingSources?: SettingSource[];
    // 隔离子进程使用的 MCP 服务器
    mcpServers?: Record<string, McpServerConfig>;
    // 是否忽略其他 MCP 配置
    strictMcpConfig?: boolean;
    env?: Record<string, string>;
    // 隔离环境额外保留的变量名
    extraAllow?: readonly string[];
    pathToClaudeCodeExecutable?: string;
    queryProvider?: QueryProvider;
    // 429 最大重试次数
    maxRetries?: number;
    /**
     * 重试前重置工作区。上一次尝试可能已经通过 Bash 改过文件,不重置会污染下一次。
     * 只读的用例可以不传。
     */
    onRetry?: (dir: string) => void;
    /**
     * 工具批准回调。传了它,permissionMode 缺省翻成 "default",
     * 且 AskUserQuestion 会被自动加进 tools —— 见文件头的陷阱 1、2。
     */
    canUseTool?: CanUseTool;
}

/**
 * 非目标工具一律放行。多数用例只关心 AskUserQuestion,
 * 其余(Read/Grep/Bash/Write/Edit)照跑就行。
 *
 * SDK 要求 allow 响应必须带 updatedInput —— 原样透传,让工具按模型的本意执行。
 */
export function passThroughNonAskUserQuestion(
    _toolName: string,
    input: Record<string, unknown>,
): {behavior: "allow"; updatedInput: Record<string, unknown>} {
    return {behavior: "allow", updatedInput: input};
}

export class RateLimitExhaustedError extends Error {
    constructor(public readonly attempts: number, public readonly lastError: unknown) {
        super(`rate limit not recovered after ${attempts} attempt(s): ${String(lastError)}`);
        this.name = "RateLimitExhaustedError";
    }
}

// --- 限流的三种形态。三种都要认,漏一种就会把可恢复的失败当成真失败 ---

/**
 * 判断抛出的错误是否表示限流
 * @param err 捕获的错误
 * @returns 是否需要按限流重试
 */
export function isRateLimitThrown(err: unknown): boolean {
    const msg = err instanceof Error ? err.message : String(err ?? "");
    return /\b429\b/.test(msg) || /rate.?limit/i.test(msg);
}

/**
 * 判断终止结果是否包含限流错误
 * @param msg SDK 事件
 * @returns 是否需要按限流重试
 */
export function isRateLimitResult(msg: SDKMessage): boolean {
    if (msg.type !== "result") {
        return false;
    }
    const errors = (msg as {errors?: unknown}).errors;
    if (!Array.isArray(errors)) {
        return false;
    }
    return errors.some((e) => /\b429\b/.test(String(e)) || /rate.?limit/i.test(String(e)));
}

/**
 * ③ 流中途冒出来的事件。**只有 status 是 `rejected` 才算真被限流。**
 *
 * SDK 的 SDKRateLimitInfo.status 取值是 `'allowed' | 'allowed_warning' | 'rejected'`
 * (sdk.d.ts)。`allowed_warning` 是"放行,顺带提醒你用了多少额度" —— 每次跑到一定
 * 用量就会发,是常态。
 *
 * 参考实现只判"这个字段在不在"。照抄那一版在本机当场炸:首航 codegraph 用例收到
 * `{"status":"allowed_warning","utilization":0.55,…}`,被判成限流 → 重试三次全废 →
 * 最后抛 RateLimitExhaustedError,而实际上那次请求**是被放行的**。
 * 结果是"额度用过半之后所有付费用例必然失败",且失败原因看着像限流、其实是误判。
 */
export function isRateLimitEvent(msg: SDKMessage): boolean {
    const info = (msg as {rate_limit_info?: {status?: string}}).rate_limit_info;
    return info?.status === "rejected";
}

/**
 * 判断错误是否表示轮次耗尽
 * @param err 捕获的错误
 * @returns 是否应保留已完成轮次
 */
export function isMaxTurnsError(err: unknown): boolean {
    const msg = err instanceof Error ? err.message : String(err ?? "");
    return /max turns/i.test(msg);
}

/**
 * 限制同时运行的 SDK 请求数量
 */
class Semaphore {
    private active = 0;
    private queue: Array<() => void> = [];

    constructor(private readonly capacity: number) {}

    /**
     * 获取一个并发名额
     */
    async acquire(): Promise<void> {
        if (this.active < this.capacity) {
            this.active++;
            return;
        }
        await new Promise<void>((resolve) => this.queue.push(resolve));
        this.active++;
    }

    /**
     * 释放一个并发名额
     */
    release(): void {
        this.active--;
        const next = this.queue.shift();
        if (next) {
            next();
        }
    }
}

const DEFAULT_SDK_CONCURRENCY = Number(process.env["PARAX_SDK_MAX_CONCURRENCY"] ?? 3);
let apiSemaphore: Semaphore | null = null;
function getApiSemaphore(): Semaphore {
    apiSemaphore ??= new Semaphore(DEFAULT_SDK_CONCURRENCY);
    return apiSemaphore;
}

/**
 * 重置单元测试使用的并发限制
 * @param capacity 最大并发数
 */
export function resetSemaphoreForTests(capacity: number): void {
    apiSemaphore = new Semaphore(capacity);
}

/**
 * 跑一次 SDK 查询,带重试。
 *
 * 重试只认 429;其余错误直接抛。退避 1s / 2s / 4s。
 * 重试用尽抛 RateLimitExhaustedError,由调用方决定怎么处理。
 */
export async function runAgentSdkTest(opts: RunAgentSdkOptions): Promise<AgentSdkResult> {
    const sem = getApiSemaphore();
    const maxRetries = opts.maxRetries ?? 3;
    const queryImpl: QueryProvider = opts.queryProvider ?? query;
    const requestedModel = opts.model;

    let attempt = 0;
    let lastErr: unknown = null;

    while (attempt <= maxRetries) {
        await sem.acquire();
        const startMs = Date.now();

        // 提到 try 外面:轮次用尽的那条分支要用已经收到的这些攒出一个结果
        const events: SDKMessage[] = [];
        const assistantTurns: SDKAssistantMessage[] = [];
        const toolCalls: AgentSdkToolCall[] = [];
        const textParts: string[] = [];
        let claudeCodeVersion = "unknown";
        let rateLimited: unknown = null;
        let terminalResult: SDKResultMessage | null = null;
        let timedOut = false;
        let timeoutId: ReturnType<typeof setTimeout> | undefined;

        try {
            // 陷阱 1:给了 canUseTool 就必须离开 bypassPermissions,否则回调被短路
            const hasCanUseTool = typeof opts.canUseTool === "function";
            const permissionMode: PermissionMode =
                opts.permissionMode ?? (hasCanUseTool ? "default" : "bypassPermissions");

            // 陷阱 2:AskUserQuestion 必须在**可用工具**清单里,否则模型压根没法调它。
            //
            // 但**不能**把它放进 allowedTools —— 参考实现(:348-355)是放那儿的,
            // 在本机 SDK 0.3.220 上这么做是反效果:实测跑一次探针,SDK 直接警告
            //   CLAUDE_SDK_CAN_USE_TOOL_SHADOWED
            //   "Bare allowedTools entries auto-approve the whole tool before the
            //    callback is consulted."
            // 官方文档也写明(sdk.d.ts:1372-1375):allowedTools 是"自动批准、不弹权限",
            // 要限制有哪些工具可用得用 `tools`。两者混用会让 canUseTool 永不触发 ——
            // 正是它本想防的那个假绿。所以这里分开:tools 声明可用,allowedTools 只放
            // 确定免批准的那些。有 canUseTool 时,免批准清单必须**不含**它要拦的工具。
            const baseTools = opts.allowedTools ?? ["Read", "Glob", "Grep", "Bash"];
            const tools = hasCanUseTool && !baseTools.includes("AskUserQuestion")
                ? [...baseTools, "AskUserQuestion"]
                : baseTools;
            // 有回调时不预批任何工具,全部落到回调手里(回调可以用
            // passThroughNonAskUserQuestion 放行不关心的那些)。
            const autoApproved = hasCanUseTool ? [] : tools;
            const abortController = new AbortController();
            if (opts.timeoutMs !== undefined) {
                timeoutId = setTimeout(() => {
                    timedOut = true;
                    abortController.abort();
                }, opts.timeoutMs);
            }

            const sdkOpts: Options = {
                ...(requestedModel === undefined ? {} : {model: requestedModel}),
                abortController,
                cwd: opts.workingDirectory,
                maxTurns: opts.maxTurns ?? 5,
                tools,
                allowedTools: autoApproved,
                disallowedTools: opts.disallowedTools,
                permissionMode,
                // 不继承操作者的 settings、项目 .claude/、本地 hooks —— 否则两次跑不可比
                settingSources: opts.settingSources ?? [],
                mcpServers: opts.mcpServers,
                strictMcpConfig: opts.strictMcpConfig,
                // 陷阱 3:这是**替换**不是合并,必须给完整的隔离环境
                env: hermeticChildEnv(opts.runtimeRoot, opts.env, {extraAllow: opts.extraAllow}),
                pathToClaudeCodeExecutable: opts.pathToClaudeCodeExecutable,
                ...(hasCanUseTool ? {canUseTool: opts.canUseTool} : {}),
            };
            // 空字符串 = 整个略过;对象或非空字符串原样传
            if (typeof opts.systemPrompt === "object" || opts.systemPrompt !== "") {
                sdkOpts.systemPrompt = opts.systemPrompt;
            }

            for await (const ev of queryImpl({prompt: opts.userPrompt, options: sdkOpts})) {
                events.push(ev);
                if (ev.type === "system" && (ev as SDKSystemMessage).subtype === "init") {
                    claudeCodeVersion = (ev as SDKSystemMessage).claude_code_version ?? "unknown";
                } else if (ev.type === "assistant") {
                    const am = ev as SDKAssistantMessage;
                    assistantTurns.push(am);
                    const content = am.message?.content;
                    if (Array.isArray(content)) {
                        for (const block of content as Array<{type: string; text?: string; name?: string; input?: unknown}>) {
                            if (block.type === "text" && block.text) {
                                textParts.push(block.text);
                            } else if (block.type === "tool_use") {
                                toolCalls.push({
                                    tool: block.name ?? "unknown",
                                    input: (block.input ?? {}) as Record<string, unknown>,
                                });
                            }
                        }
                    }
                } else if (isRateLimitEvent(ev)) {
                    rateLimited = new Error(`mid-stream rate limit: ${JSON.stringify((ev as {rate_limit_info?: unknown}).rate_limit_info)}`);
                } else if (ev.type === "result") {
                    terminalResult = ev as SDKResultMessage;
                    if (isRateLimitResult(ev)) {
                        rateLimited = new Error(`result-message rate limit: ${JSON.stringify((ev as {errors?: unknown}).errors)}`);
                    }
                }
            }

            if (rateLimited) {
                throw rateLimited;
            }
            if (!terminalResult) {
                throw new Error("query stream ended without a result event");
            }

            const model = reportedTopLevelModel(assistantTurns);
            const responseModels = reportedAssistantModels(assistantTurns);
            const routeMismatch = modelRouteMismatch(model, responseModels);
            if (routeMismatch !== null) {
                    throw new Error(routeMismatch);
                }

            return {
                events, assistantTurns, toolCalls,
                output: textParts.join("\n"),
                exitReason: (terminalResult as {subtype?: string}).subtype ?? "unknown",
                turnsUsed: (terminalResult as {num_turns?: number}).num_turns ?? assistantTurns.length,
                durationMs: Date.now() - startMs,
                costUsd: (terminalResult as {total_cost_usd?: number}).total_cost_usd ?? 0,
                model,
                responseModels,
                claudeCodeVersion,
                resolvedBinaryPath: opts.pathToClaudeCodeExecutable ?? "sdk-default",
            };
        } catch (err) {
            lastErr = err;

            if (timedOut) {
                const model = reportedTopLevelModel(assistantTurns);
                const responseModels = reportedAssistantModels(assistantTurns);
                const routeMismatch = modelRouteMismatch(model, responseModels);
                if (routeMismatch !== null) {
                    throw new Error(routeMismatch);
                }
                return {
                    events, assistantTurns, toolCalls,
                    output: textParts.join("\n"),
                    exitReason: "timeout",
                    turnsUsed: assistantTurns.length,
                    durationMs: Date.now() - startMs,
                    costUsd: 0,
                    model,
                    responseModels,
                    claudeCodeVersion,
                    resolvedBinaryPath: opts.pathToClaudeCodeExecutable ?? "sdk-default",
                };
            }

            // 轮次用尽:收到的那些轮次是真的、带信息量的。记成 error_max_turns 返回,
            // 而不是让整次跑作废。
            if (isMaxTurnsError(err)) {
                const model = reportedTopLevelModel(assistantTurns);
                const responseModels = reportedAssistantModels(assistantTurns);
                const routeMismatch = modelRouteMismatch(model, responseModels);
                if (routeMismatch !== null) {
                    throw new Error(routeMismatch);
                }
                return {
                    events, assistantTurns, toolCalls,
                    output: textParts.join("\n"),
                    exitReason: "error_max_turns",
                    turnsUsed: assistantTurns.length,
                    durationMs: Date.now() - startMs,
                    costUsd: 0, // 抛出这条路拿不到,不假装知道
                    model,
                    responseModels,
                    claudeCodeVersion,
                    resolvedBinaryPath: opts.pathToClaudeCodeExecutable ?? "sdk-default",
                };
            }

            const retryable = isRateLimitThrown(err);
            if (!retryable || attempt >= maxRetries) {
                if (retryable) {
                    throw new RateLimitExhaustedError(attempt + 1, err);
                }
                throw err;
            }
            attempt++;
            await new Promise((r) => setTimeout(r, 1000 * Math.pow(2, attempt - 1)));
            opts.onRetry?.(opts.workingDirectory);
        } finally {
            if (timeoutId !== undefined) {
                clearTimeout(timeoutId);
            }
            sem.release();
        }
    }

    throw new RateLimitExhaustedError(attempt + 1, lastErr);
}

/**
 * 统计第一个助手轮次中的工具调用数量
 * @param firstTurn 第一个助手轮次
 * @returns 工具调用数量
 */
export function firstTurnParallelism(firstTurn: SDKAssistantMessage | undefined): number {
    const content = firstTurn?.message?.content;
    if (!Array.isArray(content)) {
        return 0;
    }
    return (content as Array<{type: string}>)
        .filter((block) => block.type === "tool_use").length;
}

export {resolveClaudeBinary};
