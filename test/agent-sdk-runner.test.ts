/**
 * @fileoverview Agent SDK 运行器的单元测试。免费——用桩替掉真 SDK,不调 API。
 *
 * 移植自参考实现 test/agent-sdk-runner.test.ts。重点是那三个**假绿陷阱**:
 * 每一个只要接错,想断言 AskUserQuestion 的付费用例都会静默全过、什么都没验。
 * 这批用例的存在意义就是让接错当场红。
 *
 * 桩的做法:runner 的 queryProvider 可注入(生产走真 query),测试传一个
 * async generator 模拟 SDK 事件流,顺便把收到的 options 记下来对断言。
 */
import {describe, expect, test} from "bun:test";
import type {SDKMessage, Options, Query} from "@anthropic-ai/claude-agent-sdk";
import {
    firstTurnParallelism,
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

// --- 造事件 ---

const sysInit = (version = "1.2.3"): SDKMessage =>
    ({type: "system", subtype: "init", claude_code_version: version}) as unknown as SDKMessage;

const assistantText = (
    text: string,
    model = "provider-model",
    parentToolUseId: string | null = null,
): SDKMessage =>
    ({
        type: "assistant",
        parent_tool_use_id: parentToolUseId,
        message: {model, content: [{type: "text", text}]},
    }) as unknown as SDKMessage;

const assistantTools = (...names: string[]): SDKMessage =>
    ({
        type: "assistant",
        message: {content: names.map((n) => ({type: "tool_use", name: n, input: {a: 1}}))},
    }) as unknown as SDKMessage;

const resultOk = (over: Record<string, unknown> = {}): SDKMessage =>
    ({type: "result", subtype: "success", num_turns: 2, total_cost_usd: 0.05, ...over}) as unknown as SDKMessage;

interface Stub {
    streams: SDKMessage[][];
    calls: Array<{prompt: unknown; options: Options}>;
    throwAt?: number;
    throwError?: unknown;
}

function makeStub(config: Stub): QueryProvider {
    let idx = -1;
    return ((params: {prompt: unknown; options: Options}) => {
        idx++;
        const i = idx;
        config.calls.push({prompt: params.prompt, options: params.options});
        if (config.throwAt === i) {
            const err = config.throwError ?? new Error("stub throw");
            return (async function* (): AsyncGenerator<SDKMessage, void> { throw err; })() as unknown as Query;
        }
        const stream = config.streams[i];
        return (async function* (): AsyncGenerator<SDKMessage, void> {
            if (!stream) { throw new Error(`stub 没有第 ${i} 次调用的事件流`); }
            for (const ev of stream) { yield ev; }
        })() as unknown as Query;
    }) as QueryProvider;
}

const baseOpts = {
    systemPrompt: "" as const,
    userPrompt: "hi",
    workingDirectory: "/tmp",
    runtimeRoot: "/tmp/plugin",
};

describe("SDK 运行器：正常路径", () => {
    test("事件、助手轮次、工具调用、结果字段都收齐", async () => {
        resetSemaphoreForTests(3);
        const stub: Stub = {
            calls: [],
            streams: [[sysInit("9.9.9"), assistantText("hello"), assistantTools("Read", "Grep"), resultOk()]],
        };
        const r = await runAgentSdkTest({...baseOpts, queryProvider: makeStub(stub)});
        expect(r.events.length).toBe(4);
        expect(r.assistantTurns.length).toBe(2);
        expect(r.toolCalls.map((c) => c.tool)).toEqual(["Read", "Grep"]);
        expect(r.output).toBe("hello");
        expect(r.exitReason).toBe("success");
        expect(r.turnsUsed).toBe(2);
        expect(r.costUsd).toBe(0.05);
        expect(r.model).toBe("provider-model");
        expect(r.claudeCodeVersion).toBe("9.9.9");
    });

    test("模型归因忽略启动标签和子代理，只取父会话实际返回值", async () => {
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
                resultOk(),
            ]],
        };
        const r = await runAgentSdkTest({
            ...baseOpts,
            model: "fixture-request-model",
            queryProvider: makeStub(stub),
        });
        expect(r.model).toBe(responseRoute);
        expect(r.responseModels).toEqual([responseRoute]);
    });

    test("rejects a child response routed to a different model", async () => {
        resetSemaphoreForTests(3);
        const stub: Stub = {
            calls: [],
            streams: [[
                assistantText("main", "parent-route-model"),
                assistantText("subagent", "different-route-model", "agent-1"),
                resultOk(),
            ]],
        };
        await expect(runAgentSdkTest({...baseOpts, queryProvider: makeStub(stub)}))
            .rejects.toThrow("model_mismatch(parent=parent-route-model");
    });

    test("流结束却没有 result 事件 → 抛错，不假装成功", async () => {
        resetSemaphoreForTests(3);
        const stub: Stub = {calls: [], streams: [[sysInit(), assistantText("x")]]};
        await expect(runAgentSdkTest({...baseOpts, queryProvider: makeStub(stub)}))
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
                yield sysInit();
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
            ...baseOpts,
            timeoutMs: 10,
            queryProvider: provider,
        });

        expect(controller).toBeDefined();
        expect(controller!.signal.aborted).toBe(true);
        expect(result.exitReason).toBe("timeout");
        expect(result.output).toBe("partial before timeout");
        expect(result.costUsd).toBe(0);
        expect(calls).toBe(1);
    });

    test("first-turn parallelism counts tool-use blocks", () => {
        const turn = {message: {content: [{type: "tool_use"}, {type: "tool_use"}, {type: "text"}]}};
        expect(firstTurnParallelism(turn as never)).toBe(2);
        expect(firstTurnParallelism(undefined)).toBe(0);
        expect(firstTurnParallelism({message: {content: "not-an-array"}} as never)).toBe(0);
    });
});

describe("SDK 运行器：选项真的传到了 SDK", () => {
    test("model / cwd / maxTurns / 工具白名单 / settingSources / 二进制路径都到位", async () => {
        resetSemaphoreForTests(3);
        const stub: Stub = {calls: [], streams: [[resultOk()]]};
        await runAgentSdkTest({
            ...baseOpts,
            model: "fixture-model",
            maxTurns: 9,
            allowedTools: ["Read"],
            disallowedTools: ["Bash"],
            pathToClaudeCodeExecutable: "/opt/claude",
            queryProvider: makeStub(stub),
        });
        const o = stub.calls[0]!.options;
        expect(o.model).toBe("fixture-model");
        expect(o.cwd).toBe("/tmp");
        expect(o.maxTurns).toBe(9);
        // 没有 canUseTool 时:可用即免批准,两个清单一致
        expect(o.tools).toEqual(["Read"]);
        expect(o.allowedTools).toEqual(["Read"]);
        expect(o.disallowedTools).toEqual(["Bash"]);
        expect(o.pathToClaudeCodeExecutable).toBe("/opt/claude");
        // 不继承操作者的 settings / 项目 .claude/ / 本地 hooks
        expect(o.settingSources).toEqual([]);
    });

    test("MCP server options are passed only through the explicit SDK configuration", async () => {
        resetSemaphoreForTests(3);
        const stub: Stub = {calls: [], streams: [[resultOk()]]};
        const mcpServers = {
            codegraph: {
                type: "stdio" as const,
                command: "/opt/codegraph-server",
                args: ["--stdio"],
                env: {FIXTURE: "true"},
                alwaysLoad: true,
            },
        };
        await runAgentSdkTest({
            ...baseOpts,
            mcpServers,
            strictMcpConfig: true,
            queryProvider: makeStub(stub),
        });
        const options = stub.calls[0]!.options;
        expect(options.mcpServers).toEqual(mcpServers);
        expect(options.strictMcpConfig).toBe(true);
        expect(options.settingSources).toEqual([]);
    });

    test("未指定 model 时不传给 SDK，也不拿默认值冒充实际模型", async () => {
        resetSemaphoreForTests(3);
        const stub: Stub = {calls: [], streams: [[resultOk()]]};
        const r = await runAgentSdkTest({...baseOpts, queryProvider: makeStub(stub)});
        expect(stub.calls[0]!.options).not.toHaveProperty("model");
        expect(r.model).toBe("unknown");
    });

    test("systemPrompt 空串 = 整个不传；对象形态原样传", async () => {
        resetSemaphoreForTests(3);
        const s1: Stub = {calls: [], streams: [[resultOk()]]};
        await runAgentSdkTest({...baseOpts, systemPrompt: "", queryProvider: makeStub(s1)});
        expect(s1.calls[0]!.options.systemPrompt).toBeUndefined();

        const s2: Stub = {calls: [], streams: [[resultOk()]]};
        await runAgentSdkTest({
            ...baseOpts,
            systemPrompt: {type: "preset", preset: "claude_code", append: "extra"},
            queryProvider: makeStub(s2),
        });
        expect(s2.calls[0]!.options.systemPrompt).toEqual({type: "preset", preset: "claude_code", append: "extra"});
    });

    test("子进程环境是完整的隔离环境，不是几项拼的（陷阱 3）", async () => {
        // SDK 的 Options.env 是**替换**整个子进程环境,不是合并。
        // 传个只有两三项的对象会直接杀掉认证 —— 参考实现踩过这个坑并记了实测。
        resetSemaphoreForTests(3);
        const stub: Stub = {calls: [], streams: [[resultOk()]]};
        await runAgentSdkTest({
            ...baseOpts,
            env: {PARAX_SESSION_KIND: "headless"},
            queryProvider: makeStub(stub),
        });
        const env = stub.calls[0]!.options.env as Record<string, string>;
        expect(env["PATH"], "PATH 没进去，子进程找不到任何命令").toBeTruthy();
        expect(env["HOME"], "HOME 没被钉成隔离目录").toBeTruthy();
        expect(env["CLAUDE_CONFIG_DIR"], "配置目录没被隔离").toBeTruthy();
        expect(env["PARAX_ROOT"], "分段指针解析不了").toBe("/tmp/plugin");
        expect(env["PARAX_SESSION_KIND"]).toBe("headless");
        expect(Object.keys(env).length, "环境项太少，像是拼出来的而不是完整隔离环境")
            .toBeGreaterThan(5);
    });
});

describe("SDK 运行器：canUseTool 的两个假绿陷阱", () => {
    test("陷阱 1：给了 canUseTool，permissionMode 翻成 default", async () => {
        // 留在 bypassPermissions 的话 SDK 会短路回调,
        // 想断言 AskUserQuestion 内容的用例会悄悄全过、什么都没验。
        resetSemaphoreForTests(3);
        const stub: Stub = {calls: [], streams: [[resultOk()]]};
        await runAgentSdkTest({
            ...baseOpts,
            canUseTool: async (t, i) => passThroughNonAskUserQuestion(t, i),
            queryProvider: makeStub(stub),
        });
        expect(stub.calls[0]!.options.permissionMode).toBe("default");
    });

    test("不给 canUseTool 时保持 bypassPermissions", async () => {
        resetSemaphoreForTests(3);
        const stub: Stub = {calls: [], streams: [[resultOk()]]};
        await runAgentSdkTest({...baseOpts, queryProvider: makeStub(stub)});
        expect(stub.calls[0]!.options.permissionMode).toBe("bypassPermissions");
    });

    test("显式指定 permissionMode 时不被覆盖", async () => {
        resetSemaphoreForTests(3);
        const stub: Stub = {calls: [], streams: [[resultOk()]]};
        await runAgentSdkTest({
            ...baseOpts,
            permissionMode: "plan",
            canUseTool: async (t, i) => passThroughNonAskUserQuestion(t, i),
            queryProvider: makeStub(stub),
        });
        expect(stub.calls[0]!.options.permissionMode).toBe("plan");
    });

    test("陷阱 2：AskUserQuestion 进 tools（可用），但不进 allowedTools（免批准）", async () => {
        // 实测 SDK 0.3.220:名字进了 allowedTools 就自动批准,回调**永不触发** ——
        // SDK 自己会警告 CLAUDE_SDK_CAN_USE_TOOL_SHADOWED。参考实现塞的是
        // allowedTools,照抄会制造它本想防的那个假绿。
        resetSemaphoreForTests(3);
        const stub: Stub = {calls: [], streams: [[resultOk()]]};
        await runAgentSdkTest({
            ...baseOpts,
            allowedTools: ["Read"],
            canUseTool: async (t, i) => passThroughNonAskUserQuestion(t, i),
            queryProvider: makeStub(stub),
        });
        const o = stub.calls[0]!.options;
        expect(o.tools, "AskUserQuestion 不可用，模型根本没法调它").toContain("AskUserQuestion");
        expect(o.allowedTools, "有回调时不该预批任何工具，否则回调被架空").toEqual([]);
    });

    test("不给 canUseTool 时不会平白多出 AskUserQuestion", async () => {
        resetSemaphoreForTests(3);
        const stub: Stub = {calls: [], streams: [[resultOk()]]};
        await runAgentSdkTest({...baseOpts, allowedTools: ["Read"], queryProvider: makeStub(stub)});
        const o = stub.calls[0]!.options;
        expect(o.tools).toEqual(["Read"]);
        expect(o.allowedTools).toEqual(["Read"]);
    });

    test("canUseTool 回调本身真的传给了 SDK", async () => {
        resetSemaphoreForTests(3);
        const stub: Stub = {calls: [], streams: [[resultOk()]]};
        const cb = async (t: string, i: Record<string, unknown>) => passThroughNonAskUserQuestion(t, i);
        await runAgentSdkTest({...baseOpts, canUseTool: cb as never, queryProvider: makeStub(stub)});
        expect(typeof (stub.calls[0]!.options as {canUseTool?: unknown}).canUseTool).toBe("function");
    });

    test("放行助手原样返回输入（SDK 要求 allow 必须带 updatedInput）", () => {
        const input = {file_path: "/x"};
        expect(passThroughNonAskUserQuestion("Read", input))
            .toEqual({behavior: "allow", updatedInput: input});
    });
});

describe("SDK 运行器：限流的三种形态与重试", () => {
    test("抛出来的 429 → 重试后成功", async () => {
        resetSemaphoreForTests(3);
        const stub: Stub = {
            calls: [],
            streams: [[], [resultOk()]],
            throwAt: 0,
            throwError: new Error("429 Too Many Requests"),
        };
        const r = await runAgentSdkTest({...baseOpts, queryProvider: makeStub(stub)});
        expect(r.exitReason).toBe("success");
        expect(stub.calls.length).toBe(2);
    });

    test("result 消息里的限流 → 重试后成功", async () => {
        resetSemaphoreForTests(3);
        const stub: Stub = {
            calls: [],
            streams: [[resultOk({errors: ["rate limit exceeded"]})], [resultOk()]],
        };
        const r = await runAgentSdkTest({...baseOpts, queryProvider: makeStub(stub)});
        expect(r.exitReason).toBe("success");
        expect(stub.calls.length).toBe(2);
    });

    test("流中途的限流事件 → 重试后成功", async () => {
        resetSemaphoreForTests(3);
        const midStream = {type: "stream_event", rate_limit_info: {status: "rejected"}} as unknown as SDKMessage;
        const stub: Stub = {calls: [], streams: [[midStream, resultOk()], [resultOk()]]};
        const r = await runAgentSdkTest({...baseOpts, queryProvider: makeStub(stub)});
        expect(r.exitReason).toBe("success");
        expect(stub.calls.length).toBe(2);
    });

    test("一直限流 → 抛 RateLimitExhaustedError，不悄悄成功", async () => {
        resetSemaphoreForTests(3);
        const stub: Stub = {calls: [], streams: [], throwAt: -1};
        // 每次调用都抛 429
        const provider: QueryProvider = ((params: {prompt: unknown; options: Options}) => {
            stub.calls.push({prompt: params.prompt, options: params.options});
            return (async function* (): AsyncGenerator<SDKMessage, void> {
                throw new Error("429 rate limit");
            })() as unknown as Query;
        }) as QueryProvider;
        await expect(runAgentSdkTest({...baseOpts, maxRetries: 1, queryProvider: provider}))
            .rejects.toBeInstanceOf(RateLimitExhaustedError);
        expect(stub.calls.length).toBe(2); // 首次 + 1 次重试
    });

    test("非限流错误不重试，直接抛", async () => {
        resetSemaphoreForTests(3);
        const stub: Stub = {calls: [], streams: [[]], throwAt: 0, throwError: new Error("boom")};
        await expect(runAgentSdkTest({...baseOpts, queryProvider: makeStub(stub)}))
            .rejects.toThrow("boom");
        expect(stub.calls.length, "非限流错误不该重试").toBe(1);
    });

    test("重试前调用 onRetry 重置工作区", async () => {
        resetSemaphoreForTests(3);
        const seen: string[] = [];
        const stub: Stub = {calls: [], streams: [[], [resultOk()]], throwAt: 0, throwError: new Error("429")};
        await runAgentSdkTest({
            ...baseOpts,
            queryProvider: makeStub(stub),
            onRetry: (dir) => seen.push(dir),
        });
        // 上一次尝试可能已经用 Bash 改过文件,不重置会污染下一次
        expect(seen).toEqual(["/tmp"]);
    });

    test("轮次用尽当作『跑完但被截断』，不算失败", async () => {
        resetSemaphoreForTests(3);
        // 真实形态:先出事件,再抛 —— 已收到的那些轮次是真的,不该被丢掉
        const provider: QueryProvider = (() =>
            (async function* (): AsyncGenerator<SDKMessage, void> {
                yield sysInit();
                yield assistantText("partial");
                throw new Error("Max turns reached");
            })() as unknown as Query) as QueryProvider;
        const r = await runAgentSdkTest({...baseOpts, queryProvider: provider});
        expect(r.exitReason).toBe("error_max_turns");
        expect(r.output).toBe("partial");
        expect(r.costUsd, "抛出这条路拿不到花费，不该假装知道").toBe(0);
    });
});

describe("限流判定与二进制解析", () => {
    test("三种限流形态各自认得出来", () => {
        expect(isRateLimitThrown(new Error("HTTP 429"))).toBe(true);
        expect(isRateLimitThrown(new Error("rate-limited"))).toBe(true);
        expect(isRateLimitThrown(new Error("boom"))).toBe(false);
        expect(isRateLimitResult(resultOk({errors: ["429 slow down"]}))).toBe(true);
        expect(isRateLimitResult(resultOk())).toBe(false);
        expect(isRateLimitResult(assistantText("x"))).toBe(false);
        // 只有 rejected 算真限流。SDK 的 status 取值是
        // 'allowed' | 'allowed_warning' | 'rejected'(sdk.d.ts) —— allowed_warning 是
        // "放行,顺带提醒用量",跑到一定额度就会发。首航实测把它当限流,导致额度过半后
        // 所有付费用例必然失败,且失败原因看着像限流其实是误判。
        expect(isRateLimitEvent({type: "x", rate_limit_info: {status: "rejected"}} as unknown as SDKMessage)).toBe(true);
        expect(isRateLimitEvent({type: "x", rate_limit_info: {status: "allowed_warning", utilization: 0.55}} as unknown as SDKMessage),
            "allowed_warning 是放行提醒，不是限流").toBe(false);
        expect(isRateLimitEvent({type: "x", rate_limit_info: {status: "allowed"}} as unknown as SDKMessage)).toBe(false);
        expect(isRateLimitEvent({type: "x", rate_limit_info: {}} as unknown as SDKMessage),
            "没有 status 字段不该当成限流").toBe(false);
        expect(isRateLimitEvent(assistantText("x"))).toBe(false);
    });

    test("轮次用尽认得出来", () => {
        expect(isMaxTurnsError(new Error("Max turns reached"))).toBe(true);
        expect(isMaxTurnsError(new Error("max turns exceeded"))).toBe(true);
        expect(isMaxTurnsError(new Error("boom"))).toBe(false);
    });

    test("能在本机解析出 claude 二进制，且认环境变量覆盖", () => {
        expect(resolveClaudeBinary(), "本机 PATH 上找不到 claude").toBeTruthy();
        // 覆盖到一个不存在的名字 → null,而不是悄悄回落到 PATH 上那个
        expect(resolveClaudeBinary({PARAX_CLAUDE_BIN: "definitely-not-a-real-binary-xyz"})).toBeNull();
        // 引号会被剥掉
        expect(resolveClaudeBinary({PARAX_CLAUDE_BIN: '"claude"'})).toBe(resolveClaudeBinary({}));
    });
});
