/**
 * @fileoverview 验证 plan-case-review 独立复核由复核协议的准备和执行组成
 */
import {describe, expect, test} from "bun:test";

import type {BuildContext} from "../scripts/resolvers/index.ts";
import {genPlanCaseAdversarialReview} from "../scripts/resolvers/gen-plan-case-adversarial-review.ts";

/**
 * 构造指定宿主的最小构建上下文
 * @param hostName 宿主名称
 */
function context(hostName: string): BuildContext {
    return {skillName: "plan-case-review", tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin/", explainLevel: "default", hostName};
}

describe("genPlanCaseAdversarialReview", () => {
    test("uses the prepared Case inputs and hands actual results to the primary review on both hosts", () => {
        for (const host of ["claude", "codex"]) {
            const ctx = context(host);
            const output = genPlanCaseAdversarialReview(ctx);
            const text = output.replace(/\s+/g, " ");
            expect(text).toContain("after CASE preparation, save checks, and counter-evidence, before the complete behavioral primary review");
            expect(text).toContain("the latest complete strict Plan revision and the same complete saved independent CASE at their exact paths");
            expect(text).toContain("do not use an embedded Plan CASE node");
            expect(text).toContain("Carry the observations and any usable outside opinions into the complete primary review");
            expect(text).toContain("writes an outside-voice record only when a usable outside opinion was obtained");
        }
    });
});
