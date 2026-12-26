/**
 * @fileoverview 验证注册表的上下文透传、参数透传和前言层级
 */
import {describe, expect, test} from "bun:test";
import type {BuildContext} from "../scripts/resolvers";
const ctx: BuildContext = {skillName: "plan-review", tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin/"};
import {RESOLVERS} from "../scripts/resolvers";
import {genPlanSelectionPolicy} from "../scripts/resolvers/gen-plan-selection-policy.ts";
import {genDesignSetup} from "../scripts/resolvers/gen-design-runtime.ts";
import {genQaMethodology} from "../scripts/resolvers/gen-qa-methodology.ts";
import {genPreamble} from "../scripts/resolvers/gen-preamble.ts";
import {genPriorLearnings} from "../scripts/resolvers/gen-prior-learnings.ts";
import {genCompletionAudit, SHIP_GATE} from "../scripts/resolvers/gen-review-completion-audit.ts";
import {genBrowserCapabilityProbe} from "../scripts/resolvers/gen-browser-capability-probe.ts";
import {genReviewParallelChecklists} from "../scripts/resolvers/gen-review-parallel-checklists.ts";
import {genDesignHtmlPolicy} from "../scripts/resolvers/gen-design-html-policy.ts";
import {genDesignReviewPolicy} from "../scripts/resolvers/gen-design-review-policy.ts";
import {genDesignReviewLite} from "../scripts/resolvers/gen-design-review-lite.ts";

describe("gen-resolvers-index", () => {

    test.each([null, 0, 3, 1.5, NaN])("rejects preamble tier %s", (tier) => {
        expect(() => RESOLVERS.PREAMBLE!({...ctx, tier}))
            .toThrow(`invalid preamble-tier ${tier} in skill "${ctx.skillName}"`);
    });
    test.each([1, 2] as const)("forwards preamble tier %s", (tier) => {
        expect(RESOLVERS.PREAMBLE!({...ctx, tier}))
            .toBe(genPreamble(tier, ctx.runtimeRootVar, ctx.binDir, ctx.skillName));
    });
    test("forwards the skill name to context health and learning capture", () => {
        const save = RESOLVERS.PREAMBLE!({...ctx, skillName: "context-save"});
        const review = RESOLVERS.PREAMBLE!({...ctx, skillName: "review"});
        expect(save).not.toContain("saving progress with `/parax-context-save`");
        expect(save).toContain('"skill":"context-save"');
        expect(review).toContain("saving progress with `/parax-context-save`");
        expect(review).toContain("Use this skill's Capture Learnings example to record each finding.");
    });
    test("forwards the model to the preamble", () => {
        const own = {...ctx, model: "claude"};
        expect(RESOLVERS.PREAMBLE!(own))
            .toBe(genPreamble(2, "${PARAX_ROOT}", "${PARAX_ROOT}/bin/", ctx.skillName, "claude"));
    });
    test.each(["claude", "codex", "agy"])("forwards host context on %s", (hostName) => {
        const own = {...ctx, hostName};
        expect(RESOLVERS.PREAMBLE!(own))
            .toBe(genPreamble(2, ctx.runtimeRootVar, ctx.binDir, ctx.skillName, undefined, hostName));
        expect(RESOLVERS.DESIGN_SETUP!(own)).toBe(genDesignSetup(own));
        expect(RESOLVERS.BROWSE_CAPABILITY_GATE!(own)).toBe(genBrowserCapabilityProbe("browse", hostName));
        expect(RESOLVERS.REVIEW_PARALLEL_CHECKLISTS!({...own, skillName: "review"}))
            .toBe(genReviewParallelChecklists("review", hostName));
        expect(RESOLVERS.DESIGN_HTML_POLICY!(own)).toBe(genDesignHtmlPolicy(hostName));
        expect(RESOLVERS.DESIGN_REVIEW_POLICY!(own)).toBe(genDesignReviewPolicy(hostName));
        expect(RESOLVERS.DESIGN_REVIEW_LITE!(own)).toBe(genDesignReviewLite(hostName));
    });
    test("defaults omitted hostName to claude for host-aware resolvers", () => {
        expect(RESOLVERS.BROWSE_CAPABILITY_GATE!(ctx)).toBe(genBrowserCapabilityProbe("browse", "claude"));
        expect(RESOLVERS.REVIEW_PARALLEL_CHECKLISTS!({...ctx, skillName: "review"}))
            .toBe(genReviewParallelChecklists("review", "claude"));
        expect(RESOLVERS.DESIGN_HTML_POLICY!(ctx)).toBe(genDesignHtmlPolicy("claude"));
        expect(RESOLVERS.DESIGN_REVIEW_POLICY!(ctx)).toBe(genDesignReviewPolicy("claude"));
        expect(RESOLVERS.DESIGN_REVIEW_LITE!(ctx)).toBe(genDesignReviewLite("claude"));
    });
    test.each(["codex", "agy"])("returns an empty section index for %s", (hostName) => {
        expect(RESOLVERS.SECTION_INDEX!({...ctx, hostName})).toBe("");
    });
    test("renders the current project's prior learnings", () => {
        expect(RESOLVERS.PRIOR_LEARNINGS!(ctx)).toBe(genPriorLearnings());
    });
    test("selects the completion audit mode by placeholder name", () => {
        expect(RESOLVERS.REVIEW_COMPLETION_AUDIT!(ctx)).toBe(genCompletionAudit("review"));
        expect(RESOLVERS.SHIP_COMPLETION_AUDIT!(ctx).replace(/^> ?/gm, "")).toBe(genCompletionAudit("ship"));
        expect(RESOLVERS.SHIP_COMPLETION_GATE!(ctx)).toBe(SHIP_GATE);
    });
    test("passes only the selection mode to Plan selection", () => {
        const own = {...ctx, skillName: "plan-eng-review"};
        expect(RESOLVERS.PLAN_SELECTION_POLICY!(own, "required")).toBe(genPlanSelectionPolicy("required"));
    });
    test("forwards parameters and preserves generator errors", () => {
        expect(RESOLVERS.PLAN_SELECTION_POLICY!(ctx, "standalone")).toBe(genPlanSelectionPolicy("standalone"));
        expect(RESOLVERS.QA_METHODOLOGY!(ctx, "baseline")).toBe(genQaMethodology("baseline"));
        expect(() => RESOLVERS.QA_METHODOLOGY!(ctx, "invalid"))
            .toThrow(new Error("QA_METHODOLOGY requires baseline | repair | ship (got invalid)"));
    });
});
