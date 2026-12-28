/**
 * @fileoverview 验证 Agent SDK 运行器的事件收集选项透传限流和超时处理
 */
import {describe, expect, test} from "bun:test";
import type {Options, Query, SDKMessage} from "@anthropic-ai/claude-agent-sdk";
import {
    isMaxTurnsError,
    isRateLimitEvent,
    isRateLimitResult,
    isRateLimitThrown,
    passThroughNonAskUserQuestion,
    RateLimitExhaustedError,
    resetSemaphoreForTests,
    resolveClaudeBinary,
    runAgentSdkTest,
    type QueryProvider,
} from "./helpers/agent-sdk-runner.ts";

/**
 * 构造 SDK 初始化事件
 * @param version Claude Code 版本
 * @returns 初始化事件
 */
function systemInit(version = "1.2.3"): SDKMessage {
    return {
        type: "system",
        subtype: "init",
        claude_code_version: version,
    } as unknown as SDKMessage;
}

/**
 * 构造助手文本事件
 * @param text 助手文本
 * @param model 响应模型
 * @param parentToolUseId 父工具调用标识
 * @returns 助手文本事件
 */
function assistantText(
    text: string,
    model = "provider-model",
    parentToolUseId: string | null = null,
): SDKMessage {
    return {
        type: "assistant",
        parent_tool_use_id: parentToolUseId,
        message: {
            model,
            content: [{type: "text", text}],
        },
    } as unknown as SDKMessage;
}

/**
 * 构造助手工具调用事件
 * @param names 工具名称
 * @returns 助手工具调用事件
 */
function assistantTools(...names: string[]): SDKMessage {
    return {
        type: "assistant",
        message: {
            content: names.map((name, index) => ({
                type: "tool_use",
                id: `tool-${index + 1}`,
                name,
                input: {a: 1},
            })),
        },
    } as unknown as SDKMessage;
}

/**
 * 构造工具结果事件
 * @param toolUseId 工具调用标识
 * @returns 工具结果事件
 */
function toolResult(toolUseId: string): SDKMessage {
    return {
        type: "user",
        message: {
            content: [{
                type: "tool_result",
                tool_use_id: toolUseId,
                content: "ok",
            }],
        },
    } as unknown as SDKMessage;
}

/**
 * 构造成功结果事件
 * @param overrides 结果字段覆盖值
 * @returns 成功结果事件
 */
function successResult(overrides: Record<string, unknown> = {}): SDKMessage {
    return {
        type: "result",
        subtype: "success",
        num_turns: 2,
        total_cost_usd: 0.05,
        ...overrides,
    } as unknown as SDKMessage;
}

/**
 * SDK 查询桩配置
 */
interface Stub {
    streams: SDKMessage[][];
    calls: Array<{prompt: unknown; options: Options}>;
    throwAt?: number;
    throwError?: unknown;
}

/**
 * 构造可记录调用的 SDK 查询桩
 * @param config 查询桩配置
 * @returns SDK 查询提供器
 */
function makeStub(config: Stub): QueryProvider {
    let callIndex = -1;
    return ((params: {prompt: unknown; options: Options}) => {
        callIndex++;
        const currentIndex = callIndex;
        config.calls.push({
            prompt: params.prompt,
            options: params.options,
        });
        if (config.throwAt === currentIndex) {
            const error = config.throwError ?? new Error("stub throw");
            return (async function* (): AsyncGenerator<SDKMessage, void> {
                throw error;
            })() as unknown as Query;
        }
        const stream = config.streams[currentIndex];
        return (async function* (): AsyncGenerator<SDKMessage, void> {
            if (!stream) {
                throw new Error(`stub has no event stream for call ${currentIndex}`);
            }
            for (const event of stream) {
                yield event;
            }
        })() as unknown as Query;
    }) as QueryProvider;
}

// 所有用例共用的隔离运行选项
const BASE_OPTIONS = {
    systemPrompt: "" as const,
    userPrompt: "hi",
    workingDirectory: "/tmp",
    runtimeRoot: "/tmp/plugin",
};

describe("Agent SDK runner success paths", () => {
    test("collects events turns tool calls and result fields", async () => {
        resetSemaphoreForTests(3);
        const stub: Stub = {
            calls: [],
            streams: [[
                systemInit("9.9.9"),
                assistantText("hello"),
                assistantTools("Read", "Grep"),
                successResult(),
            ]],
        };
        const result = await runAgentSdkTest({
            ...BASE_OPTIONS,
            queryProvider: makeStub(stub),
        });
        expect(result.events.length).toBe(4);
        expect(result.assistantTurns.length).toBe(2);
        expect(result.toolCalls.map((call) => call.tool)).toEqual(["Read", "Grep"]);
        expect(result.output).toBe("hello");
        expect(result.exitReason).toBe("success");
        expect(result.turnsUsed).toBe(2);
        expect(result.costUsd).toBe(0.05);
        expect(result.usageReported).toBe(true);
        expect(result.model).toBe("provider-model");
        expect(result.claudeCodeVersion).toBe("9.9.9");
    });

    test.each([
        {total_cost_usd: undefined, num_turns: 2, reported: false},
        {total_cost_usd: 0, num_turns: undefined, reported: false},
        {total_cost_usd: 0, num_turns: 2, reported: true},
    ])("distinguishes missing SDK usage from real zero cost: %j", async ({total_cost_usd, num_turns, reported}) => {
        const terminal = successResult({total_cost_usd, num_turns});
        const result = await runAgentSdkTest({
            ...BASE_OPTIONS,
            queryProvider: makeStub({calls: [], streams: [[assistantText("done"), terminal]]}),
        });
        expect(result.usageReported).toBe(reported);
    });

    test("does not report an error-marked success terminal as successful or retry it", async () => {
        resetSemaphoreForTests(3);
        const error = "API Error: Stream error: error decoding response body";
        const terminal = successResult({is_error: true, result: error});
        const stub: Stub = {calls: [], streams: [[assistantText(error), terminal]]};
        const result = await runAgentSdkTest({...BASE_OPTIONS, queryProvider: makeStub(stub)});
        expect(result.exitReason).toBe("error_during_execution");
        expect(result.events.at(-1)).toBe(terminal);
        expect(result.output).toBe(error);
        expect(result.costUsd).toBe(0.05);
        expect(stub.calls).toHaveLength(1);
    });

    test("attributes the model from the parent response only", async () => {
        resetSemaphoreForTests(3);
        const init = {
            type: "system", subtype: "init", model: "fixture-init-label",
            claude_code_version: "1.2.3",
        } as unknown as SDKMessage;
        const responseRoute = "fixture-response-route";
        const stub: Stub = {
            calls: [],
            streams: [[
                init,
                assistantText("subagent", responseRoute, "agent-1"),
                assistantText("main", responseRoute),
                successResult(),
            ]],
        };
        const result = await runAgentSdkTest({
            ...BASE_OPTIONS,
            model: "fixture-request-model",
            queryProvider: makeStub(stub),
        });
        expect(result.model).toBe(responseRoute);
        expect(result.responseModels).toEqual([responseRoute]);
    });

    test("rejects a child response routed to a different model", async () => {
        resetSemaphoreForTests(3);
        const stub: Stub = {
            calls: [],
            streams: [[
                assistantText("main", "parent-route-model"),
                assistantText("subagent", "different-route-model", "agent-1"),
                successResult(),
            ]],
        };
        await expect(runAgentSdkTest({...BASE_OPTIONS, queryProvider: makeStub(stub)}))
            .rejects.toThrow("model_mismatch(parent=parent-route-model");
    });

    test("rejects a stream without a result event", async () => {
        resetSemaphoreForTests(3);
        const stub: Stub = {calls: [], streams: [[systemInit(), assistantText("x")]]};
        await expect(runAgentSdkTest({...BASE_OPTIONS, queryProvider: makeStub(stub)}))
            .rejects.toThrow(/without a result event/);
    });

    test("timeout aborts the SDK query and returns partial evidence", async () => {
        resetSemaphoreForTests(3);
        let calls = 0;
        let controller: AbortController | undefined;
        const provider: QueryProvider = ((params: {prompt: unknown; options: Options}) => {
            calls++;
            controller = params.options.abortController;
            return (async function* (): AsyncGenerator<SDKMessage, void> {
                yield systemInit();
                yield assistantText("partial before timeout");
                await new Promise<void>((resolve) => {
                    const signal = controller!.signal;
                    if (signal.aborted) {
                        resolve();
                        return;
                    }
                    signal.addEventListener("abort", () => resolve(), {once: true});
                });
                throw new Error("aborted by test deadline");
            })() as unknown as Query;
        }) as QueryProvider;

        const result = await runAgentSdkTest({
            ...BASE_OPTIONS,
            timeoutMs: 10,
            queryProvider: provider,
        });

        expect(controller).toBeDefined();
        expect(controller!.signal.aborted).toBe(true);
        expect(result.exitReason).toBe("timeout");
        expect(result.output).toBe("partial before timeout");
        expect(result.costUsd).toBe(0);
        expect(result.usageReported).toBe(false);
        expect(calls).toBe(1);
    });

    test("response idle timeout aborts after a tool result without another model response", async () => {
        resetSemaphoreForTests(3);
        let controller: AbortController | undefined;
        const provider: QueryProvider = ((params: {prompt: unknown; options: Options}) => {
            controller = params.options.abortController;
            return (async function* (): AsyncGenerator<SDKMessage, void> {
                yield assistantTools("Read");
                yield toolResult("tool-1");
                await new Promise<void>((resolve) => {
                    const signal = controller!.signal;
                    if (signal.aborted) {
                        resolve();
                        return;
                    }
                    signal.addEventListener("abort", () => resolve(), {once: true});
                });
                throw new Error("aborted after model response idle timeout");
            })() as unknown as Query;
        }) as QueryProvider;

        const result = await runAgentSdkTest({
            ...BASE_OPTIONS,
            timeoutMs: 1_000,
            responseIdleTimeoutMs: 20,
            queryProvider: provider,
        });

        expect(controller).toBeDefined();
        expect(controller!.signal.aborted).toBe(true);
        expect(result.exitReason).toBe("timeout");
        expect(result.durationMs).toBeLessThan(500);
    });

    test("response idle timeout pauses while a tool is running", async () => {
        resetSemaphoreForTests(3);
        let controller: AbortController | undefined;
        const provider: QueryProvider = ((params: {prompt: unknown; options: Options}) => {
            controller = params.options.abortController;
            return (async function* (): AsyncGenerator<SDKMessage, void> {
                yield assistantTools("Read");
                await new Promise((resolve) => setTimeout(resolve, 60));
                yield toolResult("tool-1");
                yield assistantText("continued after tool result");
                yield successResult();
            })() as unknown as Query;
        }) as QueryProvider;

        const result = await runAgentSdkTest({
            ...BASE_OPTIONS,
            timeoutMs: 1_000,
            responseIdleTimeoutMs: 20,
            queryProvider: provider,
        });

        expect(controller).toBeDefined();
        expect(controller!.signal.aborted).toBe(false);
        expect(result.exitReason).toBe("success");
        expect(result.output).toBe("continued after tool result");
    });
});

describe("Agent SDK option forwarding", () => {
    test("forwards model cwd turns tools settings and binary path", async () => {
        resetSemaphoreForTests(3);
        const stub: Stub = {calls: [], streams: [[successResult()]]};
        await runAgentSdkTest({
            ...BASE_OPTIONS,
            model: "fixture-model",
            maxTurns: 9,
            allowedTools: ["Read"],
            disallowedTools: ["Bash"],
            pathToClaudeCodeExecutable: "/opt/claude",
            debugFile: "/tmp/fixture-sdk-debug.log",
            queryProvider: makeStub(stub),
        });
        const options = stub.calls[0]!.options;
        expect(options.model).toBe("fixture-model");
        expect(options.cwd).toBe("/tmp");
        expect(options.maxTurns).toBe(9);
        // 没有工具回调时允许清单同时作为免批准清单
        expect(options.tools).toEqual(["Read"]);
        expect(options.allowedTools).toEqual(["Read"]);
        expect(options.disallowedTools).toEqual(["Bash"]);
        expect(options.pathToClaudeCodeExecutable).toBe("/opt/claude");
        expect(options.debugFile).toBe("/tmp/fixture-sdk-debug.log");
        // 运行器不继承操作者和项目的本机设置
        expect(options.settingSources).toEqual([]);
    });

    test("MCP server options are passed only through the explicit SDK configuration", async () => {
        resetSemaphoreForTests(3);
        const stub: Stub = {calls: [], streams: [[successResult()]]};
        const mcpServers = {
            repository: {
                type: "stdio" as const,
                command: "/opt/repository-server",
                args: ["--stdio"],
                env: {FIXTURE: "true"},
                alwaysLoad: true,
            },
        };
        await runAgentSdkTest({
            ...BASE_OPTIONS,
            mcpServers,
            strictMcpConfig: true,
            queryProvider: makeStub(stub),
        });
        const options = stub.calls[0]!.options;
        expect(options.mcpServers).toEqual(mcpServers);
        expect(options.strictMcpConfig).toBe(true);
        expect(options.settingSources).toEqual([]);
    });

    test("omits an unspecified model without inventing attribution", async () => {
        resetSemaphoreForTests(3);
        const stub: Stub = {calls: [], streams: [[successResult()]]};
        const result = await runAgentSdkTest({
            ...BASE_OPTIONS,
            queryProvider: makeStub(stub),
        });
        expect(stub.calls[0]!.options).not.toHaveProperty("model");
        expect(stub.calls[0]!.options.debugFile).toBeUndefined();
        expect(result.model).toBe("unknown");
    });

    test("omits an empty system prompt and forwards an object prompt", async () => {
        resetSemaphoreForTests(3);
        const emptyPromptStub: Stub = {calls: [], streams: [[successResult()]]};
        await runAgentSdkTest({
            ...BASE_OPTIONS,
            systemPrompt: "",
            queryProvider: makeStub(emptyPromptStub),
        });
        expect(emptyPromptStub.calls[0]!.options.systemPrompt).toBeUndefined();

        const objectPromptStub: Stub = {calls: [], streams: [[successResult()]]};
        await runAgentSdkTest({
            ...BASE_OPTIONS,
            systemPrompt: {
                type: "preset",
                preset: "claude_code",
                append: "extra",
            },
            queryProvider: makeStub(objectPromptStub),
        });
        expect(objectPromptStub.calls[0]!.options.systemPrompt).toEqual({
            type: "preset",
            preset: "claude_code",
            append: "extra",
        });
    });

    test("passes a complete isolated subprocess environment", async () => {
        // SDK 的 Options.env 会替换整个子进程环境，因此必须传入完整隔离环境以保留认证和命令解析
        resetSemaphoreForTests(3);
        const stub: Stub = {calls: [], streams: [[successResult()]]};
        await runAgentSdkTest({
            ...BASE_OPTIONS,
            env: {PARAX_SESSION_KIND: "interactive"},
            queryProvider: makeStub(stub),
        });
        const env = stub.calls[0]!.options.env as Record<string, string>;
        expect(env["PATH"], "PATH is missing from the subprocess environment").toBeTruthy();
        expect(env["HOME"], "HOME is missing from the subprocess environment").toBeTruthy();
        expect(
            env["CLAUDE_CONFIG_DIR"],
            "CLAUDE_CONFIG_DIR is missing from the subprocess environment",
        ).toBeTruthy();
        expect(env["PARAX_ROOT"], "PARAX_ROOT is missing from the subprocess environment")
            .toBe("/tmp/plugin");
        expect(env["PARAX_SESSION_KIND"]).toBe("interactive");
        expect(
            Object.keys(env).length,
            "subprocess environment does not contain the inherited variables",
        ).toBeGreaterThan(5);
    });
});

describe("Agent SDK canUseTool safeguards", () => {
    test("uses default permission mode when canUseTool is present", async () => {
        // 必须使用 default 模式触发 canUseTool 回调，否则 AskUserQuestion 断言不会执行
        resetSemaphoreForTests(3);
        const stub: Stub = {calls: [], streams: [[successResult()]]};
        await runAgentSdkTest({
            ...BASE_OPTIONS,
            /**
             * 放行非提问工具
             * @param toolName 工具名称
             * @param input 工具输入
             * @returns 工具使用决定
             */
            canUseTool: async (toolName, input) => (
                passThroughNonAskUserQuestion(toolName, input)
            ),
            queryProvider: makeStub(stub),
        });
        expect(stub.calls[0]!.options.permissionMode).toBe("default");
    });

    test("keeps bypassPermissions when canUseTool is absent", async () => {
        resetSemaphoreForTests(3);
        const stub: Stub = {calls: [], streams: [[successResult()]]};
        await runAgentSdkTest({...BASE_OPTIONS, queryProvider: makeStub(stub)});
        expect(stub.calls[0]!.options.permissionMode).toBe("bypassPermissions");
    });

    test("preserves an explicit permission mode", async () => {
        resetSemaphoreForTests(3);
        const stub: Stub = {calls: [], streams: [[successResult()]]};
        await runAgentSdkTest({
            ...BASE_OPTIONS,
            permissionMode: "plan",
            /**
             * 放行非提问工具
             * @param toolName 工具名称
             * @param input 工具输入
             * @returns 工具使用决定
             */
            canUseTool: async (toolName, input) => (
                passThroughNonAskUserQuestion(toolName, input)
            ),
            queryProvider: makeStub(stub),
        });
        expect(stub.calls[0]!.options.permissionMode).toBe("plan");
    });

    test("exposes AskUserQuestion without preapproving it", async () => {
        // AskUserQuestion 必须可用但不能预批准，否则 SDK 会跳过 canUseTool 回调
        resetSemaphoreForTests(3);
        const stub: Stub = {calls: [], streams: [[successResult()]]};
        await runAgentSdkTest({
            ...BASE_OPTIONS,
            allowedTools: ["Read"],
            /**
             * 放行非提问工具
             * @param toolName 工具名称
             * @param input 工具输入
             * @returns 工具使用决定
             */
            canUseTool: async (toolName, input) => (
                passThroughNonAskUserQuestion(toolName, input)
            ),
            queryProvider: makeStub(stub),
        });
        const options = stub.calls[0]!.options;
        expect(
            options.tools,
            "AskUserQuestion is missing from available tools",
        ).toContain("AskUserQuestion");
        expect(
            options.allowedTools,
            "tools were preapproved while canUseTool was active",
        ).toEqual([]);
    });

    test("does not add AskUserQuestion without canUseTool", async () => {
        resetSemaphoreForTests(3);
        const stub: Stub = {calls: [], streams: [[successResult()]]};
        await runAgentSdkTest({
            ...BASE_OPTIONS,
            allowedTools: ["Read"],
            queryProvider: makeStub(stub),
        });
        const options = stub.calls[0]!.options;
        expect(options.tools).toEqual(["Read"]);
        expect(options.allowedTools).toEqual(["Read"]);
    });

    test("forwards the canUseTool callback", async () => {
        resetSemaphoreForTests(3);
        const stub: Stub = {calls: [], streams: [[successResult()]]};
        /**
         * 放行非提问工具
         * @param toolName 工具名称
         * @param input 工具输入
         * @returns 工具使用决定
         */
        const callback = async (
            toolName: string,
            input: Record<string, unknown>,
        ) => passThroughNonAskUserQuestion(toolName, input);
        await runAgentSdkTest({
            ...BASE_OPTIONS,
            canUseTool: callback as never,
            queryProvider: makeStub(stub),
        });
        expect(typeof (stub.calls[0]!.options as {canUseTool?: unknown}).canUseTool)
            .toBe("function");
    });

    test("returns updatedInput when allowing a tool", () => {
        const input = {file_path: "/x"};
        expect(passThroughNonAskUserQuestion("Read", input))
            .toEqual({behavior: "allow", updatedInput: input});
    });
});

describe("Agent SDK rate-limit retries", () => {
    test("retries a thrown 429 and succeeds", async () => {
        resetSemaphoreForTests(3);
        const stub: Stub = {
            calls: [],
            streams: [[], [successResult()]],
            throwAt: 0,
            throwError: new Error("429 Too Many Requests"),
        };
        const result = await runAgentSdkTest({
            ...BASE_OPTIONS,
            queryProvider: makeStub(stub),
        });
        expect(result.exitReason).toBe("success");
        expect(stub.calls.length).toBe(2);
    });

    test("retries a rate-limited result and succeeds", async () => {
        resetSemaphoreForTests(3);
        const stub: Stub = {
            calls: [],
            streams: [[successResult({errors: ["rate limit exceeded"]})], [successResult()]],
        };
        const result = await runAgentSdkTest({
            ...BASE_OPTIONS,
            queryProvider: makeStub(stub),
        });
        expect(result.exitReason).toBe("success");
        expect(stub.calls.length).toBe(2);
    });

    test("retries a midstream rate-limit event and succeeds", async () => {
        resetSemaphoreForTests(3);
        const midStream = {
            type: "stream_event",
            rate_limit_info: {status: "rejected"},
        } as unknown as SDKMessage;
        const stub: Stub = {calls: [], streams: [[midStream, successResult()], [successResult()]]};
        const result = await runAgentSdkTest({
            ...BASE_OPTIONS,
            queryProvider: makeStub(stub),
        });
        expect(result.exitReason).toBe("success");
        expect(stub.calls.length).toBe(2);
    });

    test("throws RateLimitExhaustedError after retries are exhausted", async () => {
        resetSemaphoreForTests(3);
        const stub: Stub = {calls: [], streams: [], throwAt: -1};
        // 每次调用都抛 429
        const provider: QueryProvider = ((params: {prompt: unknown; options: Options}) => {
            stub.calls.push({prompt: params.prompt, options: params.options});
            return (async function* (): AsyncGenerator<SDKMessage, void> {
                throw new Error("429 rate limit");
            })() as unknown as Query;
        }) as QueryProvider;
        await expect(runAgentSdkTest({...BASE_OPTIONS, maxRetries: 1, queryProvider: provider}))
            .rejects.toBeInstanceOf(RateLimitExhaustedError);
        // 首次调用加一次重试
        expect(stub.calls.length).toBe(2);
    });

    test("does not retry a non-rate-limit error", async () => {
        resetSemaphoreForTests(3);
        const stub: Stub = {calls: [], streams: [[]], throwAt: 0, throwError: new Error("boom")};
        await expect(runAgentSdkTest({...BASE_OPTIONS, queryProvider: makeStub(stub)}))
            .rejects.toThrow("boom");
        expect(stub.calls.length, "non-rate-limit error was retried").toBe(1);
    });

    test("calls onRetry before retrying", async () => {
        resetSemaphoreForTests(3);
        const retriedDirectories: string[] = [];
        const stub: Stub = {
            calls: [],
            streams: [[], [successResult()]],
            throwAt: 0,
            throwError: new Error("429"),
        };
        await runAgentSdkTest({
            ...BASE_OPTIONS,
            queryProvider: makeStub(stub),
            /**
             * 记录重试工作目录
             * @param directory 工作目录
             */
            onRetry: (directory) => retriedDirectories.push(directory),
        });
        // 前一次尝试可能已经修改工作区
        expect(retriedDirectories).toEqual(["/tmp"]);
    });

    test("returns partial evidence when max turns are reached", async () => {
        resetSemaphoreForTests(3);
        // 先收到的事件仍然是有效部分结果
        const provider: QueryProvider = (() =>
            (async function* (): AsyncGenerator<SDKMessage, void> {
                yield systemInit();
                yield assistantText("partial");
                throw new Error("Reached maximum number of turns (16)");
            })() as unknown as Query) as QueryProvider;
        const result = await runAgentSdkTest({
            ...BASE_OPTIONS,
            queryProvider: provider,
        });
        expect(result.exitReason).toBe("error_max_turns");
        expect(result.output).toBe("partial");
        expect(result.usageReported).toBe(false);
        expect(result.costUsd, "cost is unavailable after a thrown max-turns error").toBe(0);
    });
});

describe("rate-limit and binary detection", () => {
    test("detects each supported rate-limit shape", () => {
        expect(isRateLimitThrown(new Error("HTTP 429"))).toBe(true);
        expect(isRateLimitThrown(new Error("rate-limited"))).toBe(true);
        expect(isRateLimitThrown(new Error("boom"))).toBe(false);
        expect(isRateLimitResult(successResult({errors: ["429 slow down"]}))).toBe(true);
        expect(isRateLimitResult(successResult())).toBe(false);
        expect(isRateLimitResult(assistantText("x"))).toBe(false);
        // 只有 rejected 表示真实限流，allowed_warning 仍允许请求继续
        expect(isRateLimitEvent({
            type: "x",
            rate_limit_info: {status: "rejected"},
        } as unknown as SDKMessage)).toBe(true);
        expect(isRateLimitEvent({
            type: "x",
            rate_limit_info: {
                status: "allowed_warning",
                utilization: 0.55,
            },
        } as unknown as SDKMessage),
        "allowed_warning is advisory and must not count as rate limiting").toBe(false);
        expect(isRateLimitEvent({
            type: "x",
            rate_limit_info: {status: "allowed"},
        } as unknown as SDKMessage)).toBe(false);
        expect(isRateLimitEvent({
            type: "x",
            rate_limit_info: {},
        } as unknown as SDKMessage),
        "event without status was treated as rate limiting").toBe(false);
        expect(isRateLimitEvent(assistantText("x"))).toBe(false);
    });

    test("detects max-turns errors", () => {
        expect(isMaxTurnsError(new Error("Max turns reached"))).toBe(true);
        expect(isMaxTurnsError(new Error("Reached maximum number of turns (16)"))).toBe(true);
        expect(isMaxTurnsError(new Error("max turns exceeded"))).toBe(true);
        expect(isMaxTurnsError(new Error("boom"))).toBe(false);
    });

    test("resolves the Claude binary and honors environment overrides", () => {
        expect(resolveClaudeBinary(), "Claude binary is missing from PATH").toBeTruthy();
        // 无效覆盖值不能静默回落到 PATH
        expect(resolveClaudeBinary({
            PARAX_CLAUDE_BIN: "definitely-not-a-real-binary-xyz",
        })).toBeNull();
        // 引号会被剥掉
        expect(resolveClaudeBinary({PARAX_CLAUDE_BIN: '"claude"'})).toBe(resolveClaudeBinary({}));
    });
});

test.each(["success", "error_max_turns", "error_during_execution"])("retains %s and closes a stream that remains open after its result", async (subtype) => {
    let closed = false;
    let drained = false;
    const queryProvider = (({options}) => {
        const stream = (async function* () {
            yield {type: "assistant", parent_tool_use_id: null, message: {model: "fixture-model", content: [{type: "text", text: "Actual response"}]}} as unknown as SDKMessage;
            yield {type: "result", subtype, num_turns: 1, total_cost_usd: 0.04} as SDKMessage;
            drained = true;
            await new Promise<void>((_resolve, reject) => {
                options!.abortController!.signal.addEventListener("abort", () => reject(new Error("fixture cleanup stalled")), {once: true});
            });
        })() as unknown as Query;
        stream.close = () => {
            closed = true;
        };
        return stream;
    }) as QueryProvider;
    const result = await runAgentSdkTest({systemPrompt: "", userPrompt: "fixture", runtimeRoot: "/tmp", workingDirectory: "/tmp", queryProvider, timeoutMs: 200, maxRetries: 0});
    expect(result.exitReason).toBe(subtype);
    expect(result.output).toBe("Actual response");
    expect(result.costUsd).toBe(0.04);
    expect(closed).toBe(true);
    expect(drained).toBe(false);
});


test.each([
    {name: "text progress", delta: {type: "text_delta", text: "part"}, timeoutMs: 1000, expected: "success"},
    {name: "tool input progress", delta: {type: "input_json_delta", partial_json: "{}"}, timeoutMs: 1000, expected: "success"},
    {name: "thinking progress", delta: {type: "thinking_delta", thinking: "part"}, timeoutMs: 1000, expected: "success"},
    {name: "metadata without content", delta: null, timeoutMs: 1000, expected: "timeout"},
    {name: "total deadline during progress", delta: {type: "text_delta", text: "part"}, timeoutMs: 60, expected: "timeout"},
])("tracks $name without extending the total deadline", async ({delta, timeoutMs, expected}) => {
    const queryProvider = (({options}) => {
        expect(options!.includePartialMessages).toBe(true);
        return (async function* () {
            for (let index = 0; index < 8; index++) {
                await Bun.sleep(20);
                if (options!.abortController!.signal.aborted) {
                    throw new Error("Fixture stream aborted");
                }
                yield {type: "stream_event", parent_tool_use_id: null, event: delta
                    ? {type: "content_block_delta", index: 0, delta}
                    : {type: "message_delta", delta: {}, usage: {output_tokens: 0}}} as SDKMessage;
            }
            yield {type: "assistant", parent_tool_use_id: null, message: {model: "fixture-model", content: [{type: "text", text: "Complete response"}]}} as unknown as SDKMessage;
            yield {type: "result", subtype: "success", num_turns: 1, total_cost_usd: 0} as SDKMessage;
        })() as unknown as Query;
    }) as QueryProvider;
    const result = await runAgentSdkTest({systemPrompt: "", userPrompt: "fixture", runtimeRoot: "/tmp", workingDirectory: "/tmp",
        queryProvider, timeoutMs, responseIdleTimeoutMs: 80, maxRetries: 0});
    expect(result.exitReason).toBe(expected);
    expect(result.events.some((event) => event.type === "stream_event")).toBe(true);
    expect(result.output).toBe(expected === "success" ? "Complete response" : "");
    expect(result.assistantTurns).toHaveLength(expected === "success" ? 1 : 0);
});


test.each([
    {name: "completes after a quiet response", timeoutMs: 400, expected: "success"},
    {name: "stops at the total deadline", timeoutMs: 80, expected: "timeout"},
])("equal response and total limits $name while retaining stream events", async ({timeoutMs, expected}) => {
    const queryProvider = (({options}) => {
        expect(options!.includePartialMessages).toBe(true);
        return (async function* () {
            yield {type: "stream_event", parent_tool_use_id: null, event: {type: "message_delta", delta: {}, usage: {output_tokens: 0}}} as SDKMessage;
            await new Promise<void>((resolve, reject) => {
                const timer = setTimeout(resolve, 160);
                options!.abortController!.signal.addEventListener("abort", () => {
                    clearTimeout(timer);
                    reject(new Error("Fixture response aborted"));
                }, {once: true});
            });
            yield {type: "assistant", parent_tool_use_id: null, message: {model: "fixture-model", content: [{type: "text", text: "Response after a quiet interval"}]}} as unknown as SDKMessage;
            yield {type: "result", subtype: "success", num_turns: 1, total_cost_usd: 0} as SDKMessage;
        })() as unknown as Query;
    }) as QueryProvider;
    const result = await runAgentSdkTest({systemPrompt: "", userPrompt: "fixture", runtimeRoot: "/tmp", workingDirectory: "/tmp",
        queryProvider, timeoutMs, responseIdleTimeoutMs: timeoutMs, maxRetries: 0});
    expect(result.exitReason).toBe(expected);
    expect(result.events[0]?.type).toBe("stream_event");
    expect(result.output).toBe(expected === "success" ? "Response after a quiet interval" : "");
});
