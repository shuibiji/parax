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
        expect(prose).toContain("planBase.sections.problemStatement");
        expect(prose).toMatch(/Confirm that the parsed Problem Statement and goal.*tell the user the exact filename/s);
    });

    test("lists Plans only when the user requests a list or another Plan", () => {
        const prose = genPlanSelectionPolicy("required");
        expect(prose).toContain("PARAX_PLAN_CANDIDATE_LIST_BEGIN");
        expect(prose).toContain("PLAN_CANDIDATE=%s");
        expect(prose).toContain("Never choose a candidate by position");
        expect(prose).toContain("`NO_PLAN` → go to the Prerequisite Skill Offer");
    });

    test("reads the exact selected Plan through the strict parser", () => {
        const prose = genPlanSelectionPolicy("required");
        const normalized = prose.replace(/\s+/g, " ");
        expect(normalized).toContain("Each successful `read-published` call returns one canonical JSON snapshot.");
        expect(normalized).toContain("If an optional field is `null`, it has no content.");
        expect(normalized).toContain(
            "PLAN_SNAPSHOT=$(bun \"${PARAX_ROOT}/bin/parax-plan.ts\" \\ read-published \"$PLAN_FILE\")",
        );
        expect(normalized).toContain("Retain that complete object as `PLAN_SNAPSHOT`");
        expect(normalized).toContain("set `PLAN_FILE` from its exact `planPath`");
        expect(normalized).toContain("use only its `body` and typed fields for this run");
        expect(normalized).toContain("Pass the same exact `PLAN_FILE`");
        expect(prose).toContain("Report the actual diagnostic and failing path");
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

    test.each(["required", "plan-review", "plan-design-review", "choose", "standalone", "skip"])(
        "%s preserves independent inputs and an adopted primary Plan", (mode) => {
            const prose = genPlanSelectionPolicy(mode).replace(/\s+/g, " ");
            expect(prose).toContain("If the consumer allows standalone work and the user has explicitly chosen");
            expect(prose).toContain("from direct requirements or an exact non-Plan source");
            expect(prose).toContain("use that consumer's existing standalone branch and inputs");
            expect(prose).toContain("For work that needs Plan selection, apply this precedence in order");
            expect(prose).toMatch(/Do not run Plan discovery for that choice.*1\. If the user explicitly names a Plan path/);
            expect(prose).toContain("An already adopted primary Plan remains binding for its task");
            expect(prose).toContain("supplementary non-Plan material");
            expect(prose).toContain("follow the consumer's existing source-change rules");
            expect(prose).toContain("Dedicated Plan review and orchestration still require a formal Plan");
        },
    );

    test.each(["required", "plan-review", "plan-design-review", "choose", "standalone", "skip"])(
        "%s handles query and read failures according to the task's Plan dependency", (mode) => {
            const prose = genPlanSelectionPolicy(mode).replace(/\s+/g, " ");
            expect(prose).toContain("A non-zero exit ends that query or read");
            expect(prose).toContain("Report the actual diagnostic and failing path");
            expect(prose).toContain("preserve the non-zero result");
            expect(prose).toContain("Discard partial paths from a failed directory scan and malformed content");
            expect(prose).toContain("Do not relabel errors as `NO_PLAN` or automatically select another Plan");
            expect(prose).toContain("If the Plan is optional material, skip it and continue the consumer's existing independent work");
            expect(prose).toContain("Ask only for missing information needed to carry out the direct request");
            expect(prose).toContain("If the Plan is required for the current work, stop only the steps that depend on it and continue independent work");
            expect(prose).toContain("A read failure does not release an already adopted primary Plan's requirement");
            expect(prose).toContain("Apply this rule to explicit paths, upstream handoffs and default discovery alike");
            expect(prose).not.toContain("STOP and report the parser error");
            expect(prose).not.toContain("An explicit or carried path that cannot be read is an error. STOP");
        },
    );

    test.each(["required", "plan-review", "plan-design-review", "choose", "standalone", "skip"])(
        "%s keeps required inputs and existing empty fields at the no-plan exit", (mode) => {
            const prose = genPlanSelectionPolicy(mode).replace(/\s+/g, " ");
            expect(prose).toContain("The mode's no-plan action preserves this task's required inputs");
            expect(prose).toContain("The standalone and skip exits apply only when this task may proceed without a Plan");
            expect(prose).toContain("If this task explicitly requires a Plan and none is available, stop only its Plan-dependent steps");
            expect(prose).toContain("For independent work that has not adopted a Plan");
            expect(prose).toContain("use the consumer's existing empty path, null or none fields");
            expect(prose).toContain("skip Plan-dependent checks, reports and writebacks");
            expect(prose).toContain("Keep the failing path in the diagnostic only");
        },
    );

    test("asks for a choice only when the listing succeeds and returns candidates", () => {
        const prose = genPlanSelectionPolicy("required").replace(/\s+/g, " ");
        expect(prose).toContain("If other Plans were read successfully, show those choices even when there were read errors.");
        expect(prose).toContain("If directory enumeration fails or every candidate fails to read, follow the failure handling below. If the block returns `NO_PLAN`, follow this mode's no-plan action above.");
        expect(prose).toContain("For a successful, nonempty list, show each exact path");
    });

    test("rejects an unknown policy mode", () => {
        expect(() => genPlanSelectionPolicy("unknown")).toThrow("unknown plan selection mode");
    });
});
