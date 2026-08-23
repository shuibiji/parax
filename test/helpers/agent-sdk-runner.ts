/**
 * @fileoverview 用 Claude Agent SDK 跑技能的运行器。
 *
 * 移植自参考实现 test/helpers/agent-sdk-runner.ts(574 行)。
 * 它与 session-runner.ts 并列:那个把 `claude -p` 当子进程驱动,这个走官方发布的
 * @anthropic-ai/claude-agent-sdk —— Claude Code 自己就建在这套原语上。
 *
 * ## 为什么非要它不可
 *
 * `claude -p` 的工具清单里**没有 AskUserQuestion**(实测:问它自己有哪些工具,
 * 43 个里没有这一个)。所以"散文说这里要问用户,它到底调没调那个工具"在 -p 路径下
 * 根本观察不到 —— parax 散文里有 410 处这样的点,一处都验不了。
 *
 * SDK 有 `canUseTool` 回调:工具批准请求会走这个回调,包括 AskUserQuestion。
 * 回调里能读到题目与选项,挑一个答回去,就像真人点了一下。这是那 410 个点唯一
 * 验得了的路。
 *
 * ## 三个照抄的假绿陷阱(每个都会让测试静默通过而什么都没断言)
 *
 * 1. **permissionMode 必须翻转**(参考实现 :344)。给了 canUseTool 却留在
 *    `bypassPermissions`,SDK 会短路回调 —— 想断言 AskUserQuestion 内容的测试
 *    会悄悄全过。所以有 canUseTool 时缺省翻成 `default`。
 * 2. **AskUserQuestion 必须在 `tools` 里,且不能在 `allowedTools` 里**。
 *    参考实现(:348-355)把它塞进 allowedTools —— 在本机 SDK 0.3.220 上这是**反的**:
 *    实测跑探针,SDK 当场警告 `CLAUDE_SDK_CAN_USE_TOOL_SHADOWED`,原文
 *    "Bare allowedTools entries auto-approve the whole tool before the callback
 *    is consulted"。官方文档同样写明(sdk.d.ts:1372-1375):allowedTools 是
 *    "自动批准、不弹权限",限制可用工具要用 `tools`。照抄那一版会让回调**永不触发**,
 *    正是它本想防的那个假绿。所以这里分开:`tools` 声明可用,`allowedTools` 只放
 *    确定免批准的;有 canUseTool 时免批准清单为空。
 * 3. **env 必须是完整的隔离环境**(参考实现 :304-310)。SDK 的 `Options.env`
 *    是**替换**子进程整个环境,不是合并 —— 传个只有两三项的对象会直接杀掉认证。
 *    那边记了实测日期:传完整的 hermetic env 能跑通、有真实计费、Bash 工具正常。
 *
 * ## 与参考实现的差异(都是 parax 侧的事实,不是随手改)
 *
 * - `hermeticChildEnv` 签名不同:parax 的第一个参数是 runtimeRoot(必填),因为
 *   parax 的 STOP 指针写的是 `${PARAX_ROOT}/skills/…` 绝对路径,指错就
 *   读不到分段。所以这里的 opts 也要求 runtimeRoot。
 * - 那边 import 了 gstack 独有的 browse/src/claude-bin;parax 用自己的
 *   test/helpers/claude-bin.ts(同样的 Bun.which 逻辑,去掉用不上的 argsPrefix)。
 * - `toSkillTestResult` 不搬:读过参考实现全文(:525-556),它的 inputChars 硬编码 0
 *   并注明 "unknown from SDK path",transcript 直接塞 SDK 事件(形状与 NDJSON 不同)。
 *   也就是说它并没有真正归一,parax 的 transcript-analysis 复用不了。与其搬一个
 *   会误导人的转换,不如让用例直接吃 AgentSdkResult。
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
    /** 原始事件流,留给需要深挖的用例。 */
    events: SDKMessage[];
    assistantTurns: SDKAssistantMessage[];
    toolCalls: AgentSdkToolCall[];
    /** 助手所有文本块拼起来。 */
    output: string;
    /** success / error_max_turns / error_during_execution / … */
    exitReason: string;
    turnsUsed: number;
    durationMs: number;
    costUsd: number;
    /** 父级响应模型；不采用系统或请求标签。 */
    model: string;
    /** 所有助手响应报告的模型，包括子代理。 */
    responseModels?: string[];
    /** SDK 自报的 Claude Code 版本(system.init 事件里)。 */
    claudeCodeVersion: string;
    /** 实际用的二进制;没钉死时是 "sdk-default"。 */
    resolvedBinaryPath: string;
}

/** 可注入,好让单元测试用桩替掉真 SDK。 */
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
    /** 分段指针解析的根。必填,理由见 hermetic-env.ts 的说明。 */
    runtimeRoot: string;
    model?: string;
    maxTurns?: number;
    /** Abort the SDK query after this deadline. Omit to leave the caller's deadline in control. */
    timeoutMs?: number;
    allowedTools?: string[];
    disallowedTools?: string[];
    permissionMode?: PermissionMode;
    settingSources?: SettingSource[];
    /** 直接提供给隔离 Agent SDK 子进程的 MCP 服务器。 */
    mcpServers?: Record<string, McpServerConfig>;
    /** 为 true 时忽略 mcpServers 之外的 MCP 配置。 */
    strictMcpConfig?: boolean;
    env?: Record<string, string>;
    /** 隔离默认剥凭据;要调外部服务的用例按名字放回。 */
    extraAllow?: readonly string[];
    pathToClaudeCodeExecutable?: string;
    queryProvider?: QueryProvider;
    /** 429 最多重试几次。缺省 3。 */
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

/** ① 直接抛出来的。 */
export function isRateLimitThrown(err: unknown): boolean {
    const msg = err instanceof Error ? err.message : String(err ?? "");
    return /\b429\b/.test(msg) || /rate.?limit/i.test(msg);
}

/** ② 藏在终止 result 消息里的。 */
export function isRateLimitResult(msg: SDKMessage): boolean {
    if (msg.type !== "result") { return false; }
    const errors = (msg as {errors?: unknown}).errors;
    if (!Array.isArray(errors)) { return false; }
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

/** 轮次用尽是 SDK 抛出来的,不是发一条 result。当"跑完但被截断"处理,不算失败。 */
export function isMaxTurnsError(err: unknown): boolean {
    const msg = err instanceof Error ? err.message : String(err ?? "");
    return /max turns/i.test(msg);
}

/** 进程级并发闸。与 bun 自己的 --concurrent 叠加。 */
class Semaphore {
    private active = 0;
    private queue: Array<() => void> = [];
    constructor(private readonly capacity: number) {}
    async acquire(): Promise<void> {
        if (this.active < this.capacity) { this.active++; return; }
        await new Promise<void>((resolve) => this.queue.push(resolve));
        this.active++;
    }
    release(): void {
        this.active--;
        const next = this.queue.shift();
        if (next) { next(); }
    }
}

const DEFAULT_SDK_CONCURRENCY = Number(process.env["PARAX_SDK_MAX_CONCURRENCY"] ?? 3);
let apiSemaphore: Semaphore | null = null;
function getApiSemaphore(): Semaphore {
    apiSemaphore ??= new Semaphore(DEFAULT_SDK_CONCURRENCY);
    return apiSemaphore;
}

/** 单元测试用:重置并发闸,免得用例之间互相影响。 */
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
                            if (block.type === "text" && block.text) { textParts.push(block.text); }
                            else if (block.type === "tool_use") {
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

            if (rateLimited) { throw rateLimited; }
            if (!terminalResult) { throw new Error("query stream ended without a result event"); }

            const model = reportedTopLevelModel(assistantTurns);
            const responseModels = reportedAssistantModels(assistantTurns);
            const routeMismatch = modelRouteMismatch(model, responseModels);
            if (routeMismatch !== null) { throw new Error(routeMismatch); }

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
                if (routeMismatch !== null) { throw new Error(routeMismatch); }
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
                if (routeMismatch !== null) { throw new Error(routeMismatch); }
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
                if (retryable) { throw new RateLimitExhaustedError(attempt + 1, err); }
                throw err;
            }
            attempt++;
            await new Promise((r) => setTimeout(r, 1000 * Math.pow(2, attempt - 1)));
            opts.onRetry?.(opts.workingDirectory);
        } finally {
            if (timeoutId !== undefined) { clearTimeout(timeoutId); }
            sem.release();
        }
    }

    throw new RateLimitExhaustedError(attempt + 1, lastErr);
}

/** 第一个助手轮里有几个 tool_use 块 —— 并行度指标。 */
export function firstTurnParallelism(firstTurn: SDKAssistantMessage | undefined): number {
    const content = firstTurn?.message?.content;
    if (!Array.isArray(content)) { return 0; }
    return (content as Array<{type: string}>).filter((b) => b.type === "tool_use").length;
}

export {resolveClaudeBinary};
