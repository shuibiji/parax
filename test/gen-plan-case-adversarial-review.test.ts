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
    return {skillName: "plan-case-review", tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin/", hostName};
}

describe("genPlanCaseAdversarialReview", () => {
    test("uses the prepared Case inputs and hands actual results to the primary review on all hosts", () => {
        for (const host of ["claude", "codex", "agy"]) {
            const ctx = context(host);
            const output = genPlanCaseAdversarialReview(ctx);
            const preflight = genPlanningVoicePreflight(ctx);
            const challenge = genPlanningVoicePass(ctx, "plan-case-review");
            const preflightAt = output.indexOf(preflight);
            expect(preflightAt).toBeGreaterThan(-1);
            const entry = output.slice(0, preflightAt).replace(/\s+/g, " ");
            expect(entry).toContain("after CASE preparation, save checks, and counter-evidence, before the complete behavioral primary review");
            expect(entry).toContain("the latest complete strict Plan revision and the same complete saved independent CASE from `readPlanCase`");
            expect(entry).toContain("do not use an embedded Plan CASE node");
            expect(entry).toContain("Give both reviewers the complete saved CASE body");
            expect(entry).toContain("Only if a reviewer needs a file, write that body once");
            expect(entry).toContain("Under Autoplan, reuse this run's preflight result and go directly to the phase challenge.");
            expect(entry).toContain("For a standalone Case review, run the preflight below.");
            const challengeAt = output.indexOf(challenge, preflightAt + preflight.length);
            expect(challengeAt).toBeGreaterThan(-1);
            const handoff = output.slice(challengeAt + challenge.length).replace(/\s+/g, " ");
            expect(handoff).toContain("Carry the observations and any usable outside opinions into the complete primary review for verification.");
            expect(handoff).toContain("Retain the actual source, distinct findings count, consensus counts, and any limitations.");
            expect(handoff).toContain("If no usable outside opinion was obtained, report that and continue the full review.");
            expect(handoff).toContain("At completion the owning workflow writes an outside-voice record only when a usable outside opinion was obtained.");
        }
    });
});
