/**
 * @fileoverview 验证注册表的上下文透传、参数透传和前言层级
 */
import {describe, expect, test} from "bun:test";
import type {BuildContext} from "../scripts/resolvers";
const ctx: BuildContext = {skillName: "plan-review", tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin"};
import {RESOLVERS} from "../scripts/resolvers";
import {genPlanSelectionPolicy} from "../scripts/resolvers/gen-plan-selection-policy.ts";
import {genDesignSetup} from "../scripts/resolvers/gen-design-runtime.ts";
import {genQaMethodology} from "../scripts/resolvers/gen-qa-methodology.ts";

describe("gen-resolvers-index", () => {

    test.each([null, 0, 3, 1.5, NaN])("rejects preamble tier %s", (tier) => {
        expect(() => RESOLVERS.PREAMBLE!({...ctx, tier})).toThrow("invalid preamble-tier");
    });
    test.each([1, 2])("accepts preamble tier %s", (tier) => {
        expect(RESOLVERS.PREAMBLE!({...ctx, tier})).toContain("Preamble");
    });
    test.each(["claude", "codex"])("forwards host context on %s", (hostName) => {
        const own = {...ctx, hostName};
        expect(RESOLVERS.DESIGN_SETUP!(own)).toBe(genDesignSetup(own));
    });
    test("forwards engineering identity without adding a selection mode", () => {
        const own = {...ctx, skillName: "plan-eng-review"};
        expect(RESOLVERS.PLAN_SELECTION_POLICY!(own, "required"))
            .toBe(genPlanSelectionPolicy("required", "plan-eng-review"));
        expect(RESOLVERS.PLAN_SELECTION_POLICY!(own, "required"))
            .not.toBe(genPlanSelectionPolicy("required"));
    });
    test("forwards parameters and preserves generator errors", () => {
        expect(RESOLVERS.PLAN_SELECTION_POLICY!(ctx, "standalone")).toBe(genPlanSelectionPolicy("standalone"));
        expect(RESOLVERS.QA_METHODOLOGY!(ctx, "baseline")).toBe(genQaMethodology("baseline"));
        expect(() => RESOLVERS.QA_METHODOLOGY!(ctx, "invalid")).toThrow();
        expect(Object.keys(RESOLVERS).length).toBe(53);
    });
});
