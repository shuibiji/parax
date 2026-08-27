/**
 * @fileoverview 验证共享计划选择散文的候选、无计划和非法模式合同
 */
import {describe, expect, test} from "bun:test";
import {genPlanSelectionPolicy} from "../scripts/resolvers/gen-plan-selection-policy.ts";

describe("shared project-plan selection prose", () => {
    test("requires an explicit choice instead of selecting the newest candidate", () => {
        const prose = genPlanSelectionPolicy("required");
        expect(prose).toContain("CANDIDATE: <path>");
        expect(prose).toContain("never select the first or newest candidate");
        expect(prose).toContain("headless");
        expect(prose).toContain("Prerequisite Skill Offer");
        expect(prose).not.toContain("AMBIGUOUS:");
    });

    test("defers implement's no-plan decision to its explicit mode fork", () => {
        const prose = genPlanSelectionPolicy("choose");
        expect(prose).toContain("`NO_PLAN` → continue to the consumer's explicit no-plan mode fork");
    });

    test("keeps optional consumers on their standalone path when no plan exists", () => {
        const prose = genPlanSelectionPolicy("standalone");
        expect(prose).toContain("`NO_PLAN` → continue in standalone mode");
    });

    test("lets standalone Codex runs skip the plan report", () => {
        const prose = genPlanSelectionPolicy("skip");
        expect(prose).toContain("`NO_PLAN` → skip this plan-file report");
    });

    test("rejects an unknown policy mode", () => {
        expect(() => genPlanSelectionPolicy("unknown")).toThrow("unknown plan selection mode");
    });
});
