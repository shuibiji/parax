/**
 * @fileoverview 验证注册表的上下文透传、参数透传和前言层级
 */
import {describe, expect, test} from "bun:test";
import type {BuildContext} from "../scripts/resolvers";
const ctx: BuildContext = {skillName: "plan-review", tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin/", explainLevel: "default"};
import {RESOLVERS} from "../scripts/resolvers";
import {genPlanSelectionPolicy} from "../scripts/resolvers/gen-plan-selection-policy.ts";
import {genDesignSetup} from "../scripts/resolvers/gen-design-runtime.ts";
import {genQaMethodology} from "../scripts/resolvers/gen-qa-methodology.ts";
import {genPreamble} from "../scripts/resolvers/gen-preamble.ts";
import {genPriorLearnings} from "../scripts/resolvers/gen-prior-learnings.ts";
import {genCompletionAudit} from "../scripts/resolvers/gen-review-completion-audit.ts";

describe("gen-resolvers-index", () => {

    test.each([null, 0, 3, 1.5, NaN])("rejects preamble tier %s", (tier) => {
        expect(() => RESOLVERS.PREAMBLE!({...ctx, tier}))
            .toThrow(`invalid preamble-tier ${tier} in skill "${ctx.skillName}"`);
    });
    test.each([1, 2])("forwards preamble tier %s", (tier) => {
        expect(RESOLVERS.PREAMBLE!({...ctx, tier}))
            .toBe(genPreamble(tier, ctx.runtimeRootVar, ctx.binDir, ctx.skillName, ctx.explainLevel));
    });
    test("forwards the explain level to the preamble", () => {
        const terse = {...ctx, explainLevel: "terse" as const};
        expect(RESOLVERS.PREAMBLE!(terse))
            .toBe(genPreamble(2, "${PARAX_ROOT}", "${PARAX_ROOT}/bin/", "plan-review", "terse"));
        expect(RESOLVERS.PREAMBLE!(terse)).not.toBe(RESOLVERS.PREAMBLE!(ctx));
    });
    test("forwards the model to the preamble", () => {
        const own = {...ctx, model: "claude"};
        expect(RESOLVERS.PREAMBLE!(own))
            .toBe(genPreamble(2, "${PARAX_ROOT}", "${PARAX_ROOT}/bin/", "plan-review", "default", "claude"));
    });
    test("forwards the host to the preamble", () => {
        expect(RESOLVERS.PREAMBLE!({...ctx, hostName: "codex"}))
            .toBe(genPreamble(2, ctx.runtimeRootVar, ctx.binDir, ctx.skillName, ctx.explainLevel, undefined, "codex"));
    });
    test.each(["claude", "codex"])("forwards host context on %s", (hostName) => {
        const own = {...ctx, hostName};
        expect(RESOLVERS.DESIGN_SETUP!(own)).toBe(genDesignSetup(own));
    });
    test("returns an empty section index for codex", () => {
        expect(RESOLVERS.SECTION_INDEX!({...ctx, hostName: "codex"})).toBe("");
    });
    test("uses the default or supplied host for prior learnings", () => {
        expect(RESOLVERS.PRIOR_LEARNINGS!(ctx)).toBe(genPriorLearnings("claude"));
        expect(RESOLVERS.PRIOR_LEARNINGS!({...ctx, hostName: "codex"})).toBe(genPriorLearnings("codex"));
    });
    test("selects the completion audit mode by placeholder name", () => {
        expect(RESOLVERS.REVIEW_COMPLETION_AUDIT!(ctx)).toBe(genCompletionAudit("review"));
        expect(RESOLVERS.SHIP_COMPLETION_AUDIT!(ctx)).toBe(genCompletionAudit("ship"));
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
