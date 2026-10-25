/**
 * @fileoverview 验证 plan-case-review 独立复核由复核协议的准备和执行组成
 */
import {describe, expect, test} from "bun:test";

import type {BuildContext} from "../scripts/resolvers/index.ts";
import {genPlanCaseAdversarialReview} from "../scripts/resolvers/gen-plan-case-adversarial-review.ts";
import {genPlanningVoicePass, genPlanningVoicePreflight} from "../scripts/resolvers/gen-planning-voice-protocol.ts";

/**
 * 构造指定宿主的最小构建上下文
 * @param hostName 宿主名称
 */
function context(hostName: string): BuildContext {
    return {skillName: "plan-case-review", tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin/", explainLevel: "default", hostName};
}

describe("genPlanCaseAdversarialReview", () => {
    test("embeds the plan-case-review preflight and pass for both hosts", () => {
        for (const host of ["claude", "codex"]) {
            const ctx = context(host);
            const output = genPlanCaseAdversarialReview(ctx);
            expect(output.startsWith("Run a fresh independent plan-case-review")).toBe(true);
            expect(output).toContain(genPlanningVoicePreflight(ctx));
            expect(output).toContain(genPlanningVoicePass(ctx, "plan-case-review"));
            expect(output).toContain("Retain the returned source and consensus counts for the outside-voice audit.");
            expect(output).toContain("before the complete behavioral primary review");
            expect(output).toContain("same complete saved independent CASE");
            expect(output).toContain("Preparation checks are not the completed primary review");
            expect(output).toContain("actual decisions, and open questions");
            expect(output).toContain("If neither voice is usable");
            expect(output.replace(/\s+/g, " ")).toContain("still perform that full review");
            expect(output.replace(/\s+/g, " ")).toContain("do not use an embedded Plan CASE node");
        }
    });
});
