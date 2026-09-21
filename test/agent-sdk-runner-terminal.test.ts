/**
 * @fileoverview 验证 SDK 流式响应计时和终止事件处理
 */
import {expect, test} from "bun:test";
import type {Query, SDKMessage} from "@anthropic-ai/claude-agent-sdk";
import {runAgentSdkTest, type QueryProvider} from "./helpers/agent-sdk-runner.ts";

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
