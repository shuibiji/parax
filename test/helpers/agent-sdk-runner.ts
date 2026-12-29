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
import {parseNDJSON, type RunSkillOptions, type SkillRunResult} from "./session-runner.ts";
import {hermeticChildEnv} from "./hermetic-env.ts";
import {resolveClaudeBinary} from "./claude-bin.ts";
import {modelRouteMismatch, reportedAssistantModels, reportedTopLevelModel} from "./model-reporting.ts";

interface AgentSdkToolCall {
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
    usageReported?: boolean;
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
 * 说明系统提示词的三种形态
 *
 * `""` 表示跳过系统提示词，非空字符串替换默认值，
 * preset 对象使用 Claude Code 默认值并允许追加内容
 */
type SystemPromptOption =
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
    // SDK 查询总超时
    timeoutMs?: number;
    // 等待模型继续响应时允许的最大静默时间
    responseIdleTimeoutMs?: number;
    // SDK 原生结构化输出约束
    outputFormat?: Options["outputFormat"];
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
    // SDK 原生诊断日志的测试留存路径
    debugFile?: string;
    queryProvider?: QueryProvider;
    // 429 最大重试次数
    maxRetries?: number;
    /**
     * 逐次批准工具调用的回调
     */
    canUseTool?: CanUseTool;
}

/**
 * 允许非提问工具继续执行
 * @param _toolName 工具名称
 * @param input 工具输入
 * @returns 允许执行的权限结果
 */
export function passThroughNonAskUserQuestion(
    _toolName: string,
    input: Record<string, unknown>,
): {behavior: "allow"; updatedInput: Record<string, unknown>} {
    return {behavior: "allow", updatedInput: input};
}

export class RateLimitExhaustedError extends Error {
    /**
     * 创建限流重试耗尽错误
     * @param attempts 已执行的尝试次数
     * @param lastError 最后一次错误
     */
    constructor(public readonly attempts: number, public readonly lastError: unknown) {
        super(`rate limit not recovered after ${attempts} attempt(s): ${String(lastError)}`);
        this.name = "RateLimitExhaustedError";
    }
}

/**
 * 判断抛出的错误是否表示限流
 * @param err 捕获的错误
 * @returns 是否需要按限流重试
 */
function isRateLimitThrown(err: unknown): boolean {
    const msg = err instanceof Error ? err.message : String(err ?? "");
    return /\b429\b/.test(msg) || /rate.?limit/i.test(msg);
}

/**
 * 判断终止结果是否包含限流错误
 * @param msg SDK 事件
 * @returns 是否需要按限流重试
 */
function isRateLimitResult(msg: SDKResultMessage): boolean {
    const errors = (msg as {errors?: unknown}).errors;
    if (!Array.isArray(errors)) {
        return false;
    }
    return errors.some((e) => /\b429\b/.test(String(e)) || /rate.?limit/i.test(String(e)));
}

/**
 * 判断流事件是否表示请求被限流拒绝
 * @param msg SDK 事件
 * @returns 是否需要按限流重试
 */
function isRateLimitEvent(msg: SDKMessage): boolean {
    const info = (msg as {rate_limit_info?: {status?: string}}).rate_limit_info;
    return info?.status === "rejected";
}

/**
 * 判断错误是否表示轮次耗尽
 * @param err 捕获的错误
 * @returns 是否应保留已完成轮次
 */
function isMaxTurnsError(err: unknown): boolean {
    const msg = err instanceof Error ? err.message : String(err ?? "");
    return /\b(?:max turns|maximum number of turns)\b/i.test(msg);
}

/**
 * 限制同时运行的 SDK 请求数量
 */
class Semaphore {
    private active = 0;
    private queue: Array<() => void> = [];

    /**
     * 创建并发限制器
     * @param capacity 最大并发数
     */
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

/**
 * 获取进程共享的 SDK 并发限制器
 * @returns 并发限制器
 */
function getApiSemaphore(): Semaphore {
    apiSemaphore ??= new Semaphore(DEFAULT_SDK_CONCURRENCY);
    return apiSemaphore;
}

/**
 * 执行带限流重试的 SDK 查询
 * @param opts SDK 查询选项
 * @returns 查询结果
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

        // 保留本轮事件，以便超时或轮次耗尽时返回已完成结果
        const events: SDKMessage[] = [];
        const assistantTurns: SDKAssistantMessage[] = [];
        const toolCalls: AgentSdkToolCall[] = [];
        const textParts: string[] = [];
        let claudeCodeVersion = "unknown";
        let rateLimited: unknown = null;
        let terminalResult: SDKResultMessage | null = null;
        let timedOut = false;
        let timeoutId: ReturnType<typeof setTimeout> | undefined;
        let responseIdleTimeoutId: ReturnType<typeof setTimeout> | undefined;

        try {
            // 工具批准回调需要由默认权限模式接管
            const hasCanUseTool = typeof opts.canUseTool === "function";
            const permissionMode: PermissionMode =
                opts.permissionMode ?? (hasCanUseTool ? "default" : "bypassPermissions");

            // 回调使用的工具必须可用，但不能预先批准
            const baseTools = opts.allowedTools ?? ["Read", "Glob", "Grep", "Bash"];
            const tools = hasCanUseTool && !baseTools.includes("AskUserQuestion")
                ? [...baseTools, "AskUserQuestion"]
                : baseTools;
            // 有回调时不预先批准任何工具
            const autoApproved = hasCanUseTool ? [] : tools;
            const abortController = new AbortController();
            let pendingToolResults = 0;

            /**
             * 暂停等待模型响应的静默计时
             */
            const pauseResponseIdleTimeout = (): void => {
                if (responseIdleTimeoutId !== undefined) {
                    clearTimeout(responseIdleTimeoutId);
                    responseIdleTimeoutId = undefined;
                }
            };

            /**
             * 开始等待模型响应的静默计时
             */
            const armResponseIdleTimeout = (): void => {
                pauseResponseIdleTimeout();
                if (opts.responseIdleTimeoutMs === undefined || pendingToolResults > 0) {
                    return;
                }
                responseIdleTimeoutId = setTimeout(() => {
                    timedOut = true;
                    abortController.abort();
                }, opts.responseIdleTimeoutMs);
            };

            if (opts.timeoutMs !== undefined) {
                timeoutId = setTimeout(() => {
                    timedOut = true;
                    abortController.abort();
                }, opts.timeoutMs);
            }
            armResponseIdleTimeout();

            const sdkOpts: Options = {
                ...(requestedModel === undefined ? {} : {model: requestedModel}),
                abortController,
                cwd: opts.workingDirectory,
                maxTurns: opts.maxTurns ?? 5,
                includePartialMessages: opts.responseIdleTimeoutMs !== undefined,
                tools,
                allowedTools: autoApproved,
                disallowedTools: opts.disallowedTools,
                permissionMode,
                // 默认隔离操作者配置和项目钩子
                settingSources: opts.settingSources ?? [],
                mcpServers: opts.mcpServers,
                strictMcpConfig: opts.strictMcpConfig,
                ...(opts.outputFormat === undefined ? {} : {outputFormat: opts.outputFormat}),
                // SDK 用完整隔离环境替换子进程环境
                env: hermeticChildEnv(opts.runtimeRoot, opts.env, {extraAllow: opts.extraAllow}),
                pathToClaudeCodeExecutable: opts.pathToClaudeCodeExecutable,
                debugFile: opts.debugFile,
                ...(hasCanUseTool ? {canUseTool: opts.canUseTool} : {}),
            };
            // 略过空字符串，其余提示原样传入
            if (opts.systemPrompt !== "") {
                sdkOpts.systemPrompt = opts.systemPrompt;
            }

            const stream = queryImpl({prompt: opts.userPrompt, options: sdkOpts});
            for await (const ev of stream) {
                events.push(ev);
                if (ev.type === "system" && (ev as SDKSystemMessage).subtype === "init") {
                    claudeCodeVersion = (ev as SDKSystemMessage).claude_code_version ?? "unknown";
                } else if (ev.type === "stream_event" && ev.event?.type === "content_block_delta") {
                    // 只按实际生成的内容续计静默时间，总超时保持不变
                    armResponseIdleTimeout();
                } else if (ev.type === "assistant") {
                    pauseResponseIdleTimeout();
                    const am = ev as SDKAssistantMessage;
                    assistantTurns.push(am);
                    const content = am.message?.content;
                    if (Array.isArray(content)) {
                        for (const block of content as Array<{type: string; text?: string; name?: string; input?: unknown}>) {
                            if (block.type === "text" && block.text) {
                                textParts.push(block.text);
                            } else if (block.type === "tool_use") {
                                pendingToolResults++;
                                toolCalls.push({
                                    tool: block.name ?? "unknown",
                                    input: (block.input ?? {}) as Record<string, unknown>,
                                });
                            }
                        }
                    }
                    armResponseIdleTimeout();
                } else if (ev.type === "user") {
                    const content = (ev as {message?: {content?: unknown}}).message?.content;
                    if (Array.isArray(content)) {
                        const completedTools = content.filter((block) => (
                            (block as {type?: string}).type === "tool_result"
                        )).length;
                        if (completedTools > 0) {
                            pendingToolResults = Math.max(0, pendingToolResults - completedTools);
                            armResponseIdleTimeout();
                        }
                    }
                } else if (isRateLimitEvent(ev)) {
                    rateLimited = new Error(`mid-stream rate limit: ${JSON.stringify((ev as {rate_limit_info?: unknown}).rate_limit_info)}`);
                } else if (ev.type === "result") {
                    pauseResponseIdleTimeout();
                    terminalResult = ev as SDKResultMessage;
                    if (isRateLimitResult(terminalResult)) {
                        rateLimited = new Error(`result-message rate limit: ${JSON.stringify((ev as {errors?: unknown}).errors)}`);
                    }
                    // 终止事件已确定结果，不再等待连接自然关闭
                    stream.close?.();
                    break;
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
                exitReason: terminalResult.subtype === "success" && terminalResult.is_error
                    ? "error_during_execution" : terminalResult.subtype ?? "unknown",
                turnsUsed: (terminalResult as {num_turns?: number}).num_turns ?? assistantTurns.length,
                durationMs: Date.now() - startMs,
                costUsd: terminalResult.total_cost_usd ?? 0,
                usageReported: Number.isFinite(terminalResult.total_cost_usd) && Number.isFinite(terminalResult.num_turns),
                model,
                responseModels,
                claudeCodeVersion,
                resolvedBinaryPath: opts.pathToClaudeCodeExecutable ?? "sdk-default",
            };
        } catch (err) {
            lastErr = err;

            if (timedOut || isMaxTurnsError(err)) {
                const model = reportedTopLevelModel(assistantTurns);
                const responseModels = reportedAssistantModels(assistantTurns);
                const routeMismatch = modelRouteMismatch(model, responseModels);
                if (routeMismatch !== null) {
                    throw new Error(routeMismatch);
                }
                return {
                    events, assistantTurns, toolCalls,
                    output: textParts.join("\n"),
                    exitReason: timedOut ? "timeout" : "error_max_turns",
                    turnsUsed: assistantTurns.length,
                    durationMs: Date.now() - startMs,
                    costUsd: 0,
                    usageReported: false,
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
        } finally {
            if (timeoutId !== undefined) {
                clearTimeout(timeoutId);
            }
            if (responseIdleTimeoutId !== undefined) {
                clearTimeout(responseIdleTimeoutId);
            }
            sem.release();
        }
    }

    throw new RateLimitExhaustedError(attempt + 1, lastErr);
}

export {resolveClaudeBinary};

/**
 * 向原会话送入答复并单独保留续做期间的事件
 * @param first 中断时捕获的宿主结果
 * @param options 续做请求及原夹具环境
 */
export async function continueCapturedSession(
    first: SkillRunResult,
    options: Pick<RunSkillOptions, "prompt" | "workingDirectory" | "runtimeRoot" | "env" | "model" |
        "maxTurns" | "timeout" | "allowedTools" | "pluginDirs">,
): Promise<SkillRunResult> {
    const session = first.transcript.find((event) => event.type === "system" && event.subtype === "init")?.session_id;
    if (typeof session !== "string") {
        throw new Error("Missing session ID in the captured transcript");
    }
    const result = await runAgentSdkTest({
        systemPrompt: {type: "preset", preset: "claude_code"},
        userPrompt: options.prompt,
        workingDirectory: options.workingDirectory,
        runtimeRoot: options.runtimeRoot,
        env: options.env,
        model: options.model,
        maxTurns: options.maxTurns,
        timeoutMs: options.timeout,
        maxRetries: 0,
        allowedTools: options.allowedTools,
        queryProvider: ({prompt, options: sdk}) => query({
            prompt,
            options: {...sdk, resume: session, plugins: options.pluginDirs?.map((path) => ({type: "local", path}))},
        }),
    });
    const parsed = parseNDJSON(result.events.map((event) => JSON.stringify(event)));
    if (result.exitReason === "success" && parsed.resultLine?.session_id !== session) {
        throw new Error("The continuation returned a different session ID");
    }
    return {
        transcript: parsed.transcript,
        toolCalls: parsed.toolCalls,
        model: parsed.model,
        responseModels: parsed.responseModels,
        output: String(parsed.resultLine?.result ?? result.output),
        exitReason: result.exitReason,
        duration: result.durationMs,
        turnsUsed: result.turnsUsed,
        costUsd: result.costUsd,
        usageReported: result.usageReported === true,
    };
}
