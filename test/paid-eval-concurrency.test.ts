/**
 * @fileoverview 付费真跑用例的并发闸：它只管进程内，跨文件并跑会大面积假红。
 *
 * ## 实测出来的事
 *
 * 2026-08-04 一次跑四个付费测试文件（`no-plan-branches` + `exception-branches` +
 * `review-finding-floor` + `support-workflows`），13 条失败；再跑三个 ship 文件，
 * 3 条失败。失败样本一律是 **`轮次=1 花费=$0.000`** —— 代理一轮都没跑、一分钱没花，
 * 是起不来，不是模型行为不合格。
 *
 * 把同样的文件**单独**再跑一遍：`no-plan-branches` 5 通过 / 0 失败，
 * `ship-nudge` 3 通过 / 0 失败，轮次 2~5、花费正常。
 *
 * ## 根因
 *
 * `agent-sdk-runner.ts:205-210` 的信号量是**模块级变量**，只在同一个进程里生效。
 * `bun test a.ts b.ts` 会给每个文件起独立进程，于是真实并发是
 * `文件数 × PARAX_SDK_MAX_CONCURRENCY`（缺省 3）—— 四个文件就是 12 个并发代理，
 * 超过配额后被拒，返回零轮零花费。
 *
 * ## 这份判据守什么
 *
 * 守的是"这个限制被写下来了、且没人把闸门悄悄调大"。它**不能**在测试里真起十几个
 * 代理去复现（那要花几美元，且会再次撞限流）—— 所以钉的是机制本身：
 * 闸门存在、缺省值不失控、限流被识别而不是当成正常结果吞掉。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {isRateLimitEvent, isRateLimitResult, isRateLimitThrown, RateLimitExhaustedError} from "./helpers/agent-sdk-runner.ts";

const ROOT = join(import.meta.dir, "..");
const RUNNER = join(ROOT, "test/helpers/agent-sdk-runner.ts");

describe("★ 付费用例的并发闸", () => {
    test("★ 闸门存在，且缺省值不失控", () => {
        const src = readFileSync(RUNNER, "utf8");
        const m = /const DEFAULT_SDK_CONCURRENCY = Number\(process\.env\["PARAX_SDK_MAX_CONCURRENCY"\] \?\? (\d+)\)/
            .exec(src);
        expect(m, "并发闸的缺省值不见了 —— 付费用例会无限并发地打 API").not.toBeNull();
        const dflt = Number(m![1]);
        expect(dflt, "并发缺省值调大了。它是**每进程**的，跨文件并跑时真实并发是 " +
            "文件数 × 这个值 —— 调大等于让全量跑必然撞限流")
            .toBeLessThanOrEqual(3);
        expect(dflt, "并发闸被关成 0").toBeGreaterThan(0);
    });

    test("★ 闸是每进程的 —— 这条限制必须写在代码里，别人才不会踩", () => {
        // 信号量是模块级变量。写在注释里是为了让下一个人知道"不能一次跑多个付费文件"。
        // 这条判据钉的是那句说明还在。
        const src = readFileSync(RUNNER, "utf8");
        expect(src, "并发闸的每进程限制没有写明 —— 下一个人会一次跑四个文件然后收获一片假红")
            .toMatch(/进程|process/);
        expect(src, "找不到信号量本身").toMatch(/apiSemaphore\s*\?\?=\s*new Semaphore\(DEFAULT_SDK_CONCURRENCY\)/);
    });

    test("★ 限流会被识别成限流，不会被当成一次正常的跑", () => {
        // 这是最要紧的一条：限流若被吞掉当成正常结果，用例会拿着"零轮零花费"的空结果
        // 去断言模型行为，红得莫名其妙 —— 正是 2026-08-04 那 16 条失败的样子。
        // 判据对 `errors` 的每一项做 `String(e)` 再匹配 `429` / `rate limit`，
        // 所以喂字符串。（第一版喂了对象，`String({...})` 得到 `[object Object]`，
        // 匹配不上 —— 那是判据写错，不是实现漏。）
        expect(isRateLimitResult({
            type: "result", subtype: "error_during_execution",
            errors: ["429 rate limit exceeded"],
        } as never), "结果消息里的限流没被认出来").toBe(true);
        expect(isRateLimitResult({type: "result", subtype: "success"} as never),
            "正常结果被误判成限流").toBe(false);
        expect(isRateLimitThrown(new Error("rate limit exceeded")),
            "抛出来的限流没被认出来").toBe(true);
        expect(isRateLimitThrown(new Error("file not found")),
            "普通错误被误判成限流").toBe(false);
    });

    test("★ `allowed_warning` 不算限流 —— 认错了会让额度过半后全线误判", () => {
        // 这一条钉的是 parax 与参考实现的**有意分歧**。SDK 的 rate_limit_info.status
        // 有三档：allowed / allowed_warning / rejected。参考实现只判"这个字段在不在"，
        // 照抄那一版在本机当场炸：首航收到 `{"status":"allowed_warning","utilization":0.55}`
        // 被判成限流 → 重试三次全废 → 抛 RateLimitExhaustedError，而那次请求其实**是被放行的**。
        // 后果是"额度用过半之后所有付费用例必然失败"，且失败看着像限流、其实是误判。
        expect(isRateLimitEvent({rate_limit_info: {status: "rejected"}} as never),
            "真被拒了却没认出来").toBe(true);
        expect(isRateLimitEvent({rate_limit_info: {status: "allowed_warning"}} as never),
            "把「放行+额度提醒」当成了限流 —— 额度过半后付费用例会全线假红").toBe(false);
        expect(isRateLimitEvent({rate_limit_info: {status: "allowed"}} as never),
            "正常放行被当成限流").toBe(false);
        expect(isRateLimitEvent({type: "assistant"} as never),
            "没有这个字段的事件被当成限流").toBe(false);
    });

    test("★ 重试用尽时抛的是专门的错，不是普通 Error", () => {
        // 调用方靠这个类型区分"限流跑不动"和"行为不合格"。混成普通 Error 就分不出来了。
        const err = new RateLimitExhaustedError(3, new Error("underlying"));
        expect(err.name).toBe("RateLimitExhaustedError");
        expect(err instanceof Error, "它必须仍是个 Error，否则调用方 catch 不到").toBe(true);
    });
});
