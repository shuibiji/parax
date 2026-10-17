/**
 * @fileoverview 验证规划和设计长期决定的记录时机与失败处理
 */
import {describe, expect, test} from "bun:test";

import {genCaptureDecisions} from "../scripts/resolvers/gen-capture-decisions.ts";

describe("genCaptureDecisions", () => {
    test.each(["design-consultation", "design-shotgun", "design-html", "design-review"])(
        "%s captures durable decisions during the current step", (skillName) => {
            const output = genCaptureDecisions(skillName);
            expect(output).toContain("immediately after the user confirms");
            expect(output).toContain("Do not wait for a Plan or design artifact to be published");
            expect(output).toContain("already recorded by the question rules");
            expect(output).toContain("supersede");
            expect(output).toContain("read-active");
            expect(output).toContain("continue the current business step");
            expect(output).not.toContain("Plan published successfully.");
            expect(output).not.toContain("Handoff");
            expect(output).not.toContain("After all write attempts");
        },
    );

    test("Plan Review writes one branch summary without touching the Plan on failure", () => {
        const output = genCaptureDecisions("plan-review");
        expect(output).toContain("{\"decision\":\"Plan review (<MODE>): <SCOPE_SUMMARY>\"");
        expect(output).toContain("\"scope\":\"branch\",\"source\":\"skill\",\"confidence\":8}");
        expect(output).toContain("Decision Log write failed; the published Plan remains valid.");
        expect(output).toContain("do not roll back,\nblock, or invalidate the already published Plan.");
    });

    test("engineering capture follows its existing Ledger and caller-owned summary", () => {
        const output = genCaptureDecisions("plan-eng-review");
        expect(output).toContain("Enter after this run's Ledger and the caller's engineering summary");
        expect(output).toContain("caller writes that summary through the existing generic writer");
        expect(output).toContain("only captures the subsequent durable decisions");
        expect(output).not.toContain("Plan review (<MODE>)");
    });

    test("writes nothing when no decision is durable", () => {
        expect(genCaptureDecisions("plan")).toContain("If nothing crosses that durability boundary, write nothing.");
    });

    test("supports the three scopes, writing and superseding", () => {
        const output = genCaptureDecisions("plan");
        expect(output).toContain("Use `scope:\"branch\"` for a decision that applies only to the current branch, or `scope:\"issue\"` with an explicit `issue` value");
        expect(output).toContain("printf '%s' \"$DECISION_JSON\" | bun ${PARAX_ROOT}/bin/parax-decision.ts write");
        expect(output).toContain("| bun ${PARAX_ROOT}/bin/parax-decision.ts supersede \"<target-id>\"");
        expect(output).toContain("bun ${PARAX_ROOT}/bin/parax-decision.ts read-active");
    });

    test("Plan reports a failed write and continues to Handoff", () => {
        const output = genCaptureDecisions("plan");
        expect(output).toContain("Plan published successfully.\nDecision Log write failed: <actual error>");
        expect(output).toContain("Then continue to Handoff with the already published Plan.");
    });

    test.each(["plan-design-review", "plan-eng-review", "plan-case-review"])("%s reports a failed write and continues its remaining steps", (skill) => {
        expect(genCaptureDecisions(skill)).toContain("Continue with Dashboard, Review Report, Learning, and Handoff.");
    });
});
