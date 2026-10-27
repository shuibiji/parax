/**
 * @fileoverview 验证共享 Plan 选择散文的路径优先级和无计划合同
 */
import {describe, expect, test} from "bun:test";

import {genPlanSelectionPolicy} from "../scripts/resolvers/gen-plan-selection-policy.ts";

describe("shared project Plan selection prose", () => {
    test("defaults to the most recently modified Plan and reports the choice", () => {
        const prose = genPlanSelectionPolicy("required");
        expect(prose).toContain("most recently modified");
        expect(prose).toContain("PLAN_SELECTED=%s");
        expect(prose).toContain("tell the user the exact filename");
        expect(prose).toContain("planBase.sections.problemStatement");
        expect(prose.indexOf("Confirm that the parsed Problem Statement and goal"))
            .toBeLessThan(prose.indexOf("tell the user the exact filename"));
    });

    test("lists every Plan when the default cannot be used", () => {
        const prose = genPlanSelectionPolicy("required");
        expect(prose).toContain("PARAX_PLAN_CANDIDATE_LIST_BEGIN");
        expect(prose).toContain("PLAN_CANDIDATE=%s");
        expect(prose).toContain("Show every returned exact path");
        expect(prose).toContain("Never choose a candidate by position");
        expect(prose).toContain("Prerequisite Skill Offer");
    });

    test("reads the exact selected Plan through the strict parser", () => {
        const prose = genPlanSelectionPolicy("required");
        const normalized = prose.replace(/\s+/g, " ");
        expect(normalized).toContain(
            "PLAN_SNAPSHOT=$(bun ${PARAX_ROOT}/bin/parax-plan.ts \\ read-published \"$PLAN_FILE\")",
        );
        expect(normalized).toContain("Retain that complete object as `PLAN_SNAPSHOT`");
        expect(normalized).toContain("set `PLAN_FILE` from its exact `planPath`");
        expect(normalized).toContain("`planBase`, `failureModes`, `engFailureModes`, `implementationTasks`");
        expect(normalized).toContain("use only its `body` and typed fields for this run");
        expect(normalized).toContain("Pass the same exact `PLAN_FILE`");
        expect(prose).toContain("STOP and report the parser error");
    });

    test("stops standalone Plan Review and recommends Plan creation", () => {
        const prose = genPlanSelectionPolicy("plan-review");
        expect(prose).toContain(
            "standalone Plan Review requires one existing formal Plan, and recommend `/parax-plan`",
        );
    });

    test("stops standalone Plan Design Review and recommends Plan creation", () => {
        const prose = genPlanSelectionPolicy("plan-design-review");
        expect(prose).toContain(
            "standalone Plan Design Review requires one existing formal Plan, and recommend `/parax-plan`",
        );
    });

    test("defers implement's no-Plan decision to its explicit mode fork", () => {
        const prose = genPlanSelectionPolicy("choose");
        expect(prose).toContain("`NO_PLAN` → continue to the consumer's explicit no-plan mode fork");
    });

    test("keeps optional consumers on their standalone path when no Plan exists", () => {
        const prose = genPlanSelectionPolicy("standalone");
        expect(prose).toContain("`NO_PLAN` → continue in standalone mode");
    });

    test("lets standalone Codex runs skip the Plan report", () => {
        const prose = genPlanSelectionPolicy("skip");
        expect(prose).toContain("`NO_PLAN` → skip this plan-file report");
    });

    test("rejects an unknown policy mode", () => {
        expect(() => genPlanSelectionPolicy("unknown")).toThrow("unknown plan selection mode");
    });
});
