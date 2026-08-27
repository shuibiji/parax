/**
 * @fileoverview 验证当前会话路由上的 LLM 判官请求和失败策略
 */
import {describe, expect, test} from "bun:test";

import {
    callCurrentRouteJson,
    callCurrentRouteJudge,
    parseJudgeJson,
    resolveCurrentJudgeRoute,
    type CurrentJudgeTransport,
} from "./helpers/current-route-judge.ts";

/**
 * 构造判官传输层的文本响应
 * @param text 响应正文
 * @returns 最小响应对象
 */
function response(text: string): {content: Array<{type: "text"; text: string}>; model: string} {
    return {content: [{type: "text", text}], model: "route-response"};
}

/**
 * 构造当前会话判官路由环境
 * @param model 评测模型名称
 * @returns 路由环境变量
 */
function routeEnv(model = "route-model"): Record<string, string> {
    return {
        PARAX_EVALS_MODEL: model,
        ANTHROPIC_MODEL: "fallback-model",
        ANTHROPIC_BASE_URL: "http://127.0.0.1:8317",
    };
}

describe("current-route LLM judge", () => {
    test("inherits the eval model before the current session model", () => {
        expect(resolveCurrentJudgeRoute(routeEnv())).toEqual({
            model: "route-model",
            baseURL: "http://127.0.0.1:8317",
        });
        expect(resolveCurrentJudgeRoute({
            ANTHROPIC_MODEL: "session-route-model",
            ANTHROPIC_BASE_URL: "http://127.0.0.1:8317",
        }).model).toBe("session-route-model");
    });

    test("fails closed when the model or route is missing", () => {
        expect(() => resolveCurrentJudgeRoute({
            ANTHROPIC_BASE_URL: "http://127.0.0.1:8317",
        })).toThrow("current model route is unavailable");
        expect(() => resolveCurrentJudgeRoute({
            ANTHROPIC_MODEL: "session-route-model",
        })).toThrow("current model route is unavailable");
    });

    test("rejects every non-loopback route before transport", async () => {
        for (const baseURL of [
            "https://api.anthropic.com",
            "http://localhost:8317",
            "http://127.0.0.2:8317",
            "http://127.0.0.1.example:8317",
        ]) {
            expect(() => resolveCurrentJudgeRoute({
                ANTHROPIC_MODEL: "session-route-model",
                ANTHROPIC_BASE_URL: baseURL,
            })).toThrow("loopback");
        }
    });

    test("sends the inherited route and parses the judge object", async () => {
        const calls: Array<Record<string, unknown>> = [];
        /**
         * 记录请求并返回有效判官响应
         * @param request 判官请求
         * @returns 判官响应
         */
        const transport: CurrentJudgeTransport = async (request) => {
            calls.push({...request});
            return response("Judge result:\n```json\n{\"passed\":true,\"reasoning\":\"complete\"}\n```");
        };

        const result = await callCurrentRouteJson<{passed: boolean; reasoning: string}>(
            "grade this artifact",
            {env: routeEnv("inherited-route"), transport},
        );

        expect(result).toEqual({passed: true, reasoning: "complete"});
        expect(calls).toHaveLength(1);
        expect(calls[0]).toMatchObject({
            model: "inherited-route",
            baseURL: "http://127.0.0.1:8317",
            prompt: "grade this artifact",
        });
        expect(calls[0]?.["signal"]).toBeInstanceOf(AbortSignal);
    });

    test("rejects malformed and non-object judge output", () => {
        expect(() => parseJudgeJson("not json")).toThrow("parseable JSON object");
        expect(() => parseJudgeJson("[true]")).toThrow("JSON object");
        expect(() => parseJudgeJson("{\"passed\":")).toThrow("parseable JSON object");
    });

    test("aborts a request at the explicit deadline", async () => {
        let calls = 0;
        /**
         * 等待中止信号后报告超时
         * @param signal 请求中止信号
         * @returns 不返回成功响应
         */
        const transport: CurrentJudgeTransport = async ({signal}) => {
            calls++;
            await new Promise<void>((resolve) => {
                if (signal.aborted) {
                    resolve();
                    return;
                }
                signal.addEventListener("abort", () => resolve(), {once: true});
            });
            throw new Error("request aborted by deadline");
        };

        await expect(callCurrentRouteJudge("grade", {
            env: routeEnv(),
            transport,
            timeoutMs: 10,
            retryDelayMs: 0,
        })).rejects.toThrow("request aborted by deadline");
        expect(calls).toBe(1);
    });

    test("retries HTTP 429 exactly once", async () => {
        let calls = 0;
        /**
         * 首次返回限流错误后返回成功响应
         * @returns 判官响应
         */
        const transport: CurrentJudgeTransport = async () => {
            calls++;
            if (calls === 1) {
                throw Object.assign(new Error("rate limited"), {status: 429});
            }
            return response("{\"passed\":true}");
        };

        await expect(callCurrentRouteJudge("grade", {
            env: routeEnv(),
            transport,
            retryDelayMs: 0,
        })).resolves.toEqual({passed: true});
        expect(calls).toBe(2);
    });

    test("does not retry deterministic request failures or fail open", async () => {
        let calls = 0;
        /**
         * 返回确定性的请求错误
         * @returns 不返回成功响应
         */
        const transport: CurrentJudgeTransport = async () => {
            calls++;
            throw Object.assign(new Error("invalid request"), {status: 400});
        };

        await expect(callCurrentRouteJudge("grade", {
            env: routeEnv(),
            transport,
            retryDelayMs: 0,
        })).rejects.toThrow("invalid request");
        expect(calls).toBe(1);
    });
});
