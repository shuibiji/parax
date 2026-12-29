/**
 * @fileoverview 验证共享 Plan 选择规则、无计划出口和路径交接
 */
import {describe, expect, test} from "bun:test";

import {genPlanSelectionPolicy} from "../scripts/resolvers/gen-plan-selection-policy.ts";

describe("shared project Plan selection prose", () => {
    const prose = genPlanSelectionPolicy("required").replace(/\s+/g, " ");

    test("only the no-plan action and the final handoff vary by mode", () => {
        const phase = "Pass the same exact\n`PLAN_FILE` through every remaining phase.";
        const stage = "Pass the same exact\n`PLAN_FILE` through every remaining stage and downstream handoff.";
        const common = new Set<string>();
        for (const [mode, action, handoff] of [
            ["required", "go to the Prerequisite Skill Offer; this stage requires a plan.", stage],
            ["plan-review", "STOP, report that standalone Plan Review requires one existing formal Plan, and recommend `/parax-plan`.", phase],
            ["plan-design-review", "STOP, report that standalone Plan Design Review requires one existing formal Plan, and recommend `/parax-plan`.", phase],
            ["choose", "continue to the consumer's explicit no-plan mode fork; do not assume a mode.", stage],
            ["standalone", "continue in standalone mode; no plan-scoped checks apply.", stage],
            ["skip", "skip this plan-file report; the run remains valid without a plan.", stage],
        ] as const) {
            const policy = genPlanSelectionPolicy(mode);
            const exit = `\n\n\`NO_PLAN\` → ${action}\n\n`;
            expect(policy, mode).toContain(exit);
            expect(policy.endsWith(handoff), mode).toBe(true);
            common.add(policy.slice(0, -handoff.length).replace(exit, "\n\n"));
        }
        expect(common.size).toBe(1);
    });

    test("checks relevance before announcing the selected reference and parsed goal", () => {
        expect(prose).toMatch(/Confirm that the parsed Problem Statement and goal.*tell the user the exact reference and its parsed `planBase\.sections\.problemStatement`/);
    });

    test("describes the strict snapshot and its empty optional fields", () => {
        expect(prose).toContain("Each successful `read-published` call returns one canonical JSON snapshot.");
        expect(prose).toContain("If an optional field is `null`, it has no content.");
    });

    test("preserves independent inputs and an adopted primary Plan", () => {
        expect(prose).toContain("If the consumer allows standalone work and the user has explicitly chosen");
        expect(prose).toContain("from direct requirements or an exact non-Plan source");
        expect(prose).toContain("use that consumer's existing standalone branch and inputs");
        expect(prose).toContain("For work that needs Plan selection, apply this precedence in order");
        expect(prose).toMatch(/Do not run Plan discovery for that choice.*1\. If the user explicitly names a Plan reference/);
        expect(prose).toContain("An already adopted primary Plan remains binding for its task");
        expect(prose).toContain("supplementary non-Plan material");
        expect(prose).toContain("follow the consumer's existing source-change rules");
        expect(prose).toContain("Dedicated Plan review and orchestration still require a formal Plan");
    });

    test("handles query and read failures according to the task's Plan dependency", () => {
        expect(prose).toContain("A non-zero exit ends that query or read");
        expect(prose).toContain("Report the actual diagnostic and failing reference");
        expect(prose).toContain("preserve the non-zero result");
        expect(prose).toContain("Discard partial references from a failed project query and malformed content");
        expect(prose).toContain("Do not relabel errors as `NO_PLAN` or automatically select another Plan");
        expect(prose).toContain("If the Plan is optional material, skip it and continue the consumer's existing independent work");
        expect(prose).toContain("Ask only for missing information needed to carry out the direct request");
        expect(prose).toContain("If the Plan is required for the current work, stop only the steps that depend on it and continue independent work");
        expect(prose).toContain("A read failure does not release an already adopted primary Plan's requirement");
        expect(prose).toContain("Apply this rule to explicit references, upstream handoffs and default discovery alike");
        expect(prose).not.toContain("STOP and report the parser error");
        expect(prose).not.toContain("An explicit or carried path that cannot be read is an error. STOP");
    });

    test("keeps required inputs and existing empty fields at the no-plan exit", () => {
        expect(prose).toContain("The mode's no-plan action preserves this task's required inputs");
        expect(prose).toContain("The standalone and skip exits apply only when this task may proceed without a Plan");
        expect(prose).toContain("If this task explicitly requires a Plan and none is available, stop only its Plan-dependent steps");
        expect(prose).toContain("For independent work that has not adopted a Plan");
        expect(prose).toContain("use the consumer's existing empty reference, null or none fields");
        expect(prose).toContain("skip Plan-dependent checks, reports and writebacks");
        expect(prose).toContain("Keep the failing reference in the diagnostic only");
    });

    test("asks for a choice only when the listing succeeds and returns candidates", () => {
        expect(prose).toContain("It lists only project references, titles and Problem Statements in descending key timestamp order");
        expect(prose).toContain("Discard partial references from a failed project query and malformed content.");
        expect(prose).toContain("If the block returns `NO_PLAN`, follow this mode's no-plan action above. A list is not a selected snapshot.");
        expect(prose).toContain("For a successful, nonempty list, show each exact reference");
    });
});
