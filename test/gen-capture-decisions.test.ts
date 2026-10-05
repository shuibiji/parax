/**
 * @fileoverview 验证 Plan 发布后写入长期决定的两种写法和失败处理
 */
import {describe, expect, test} from "bun:test";

import {genCaptureDecisions} from "../scripts/resolvers/gen-capture-decisions.ts";

describe("genCaptureDecisions", () => {
    test("Plan Review writes one branch summary without touching the Plan on failure", () => {
        const output = genCaptureDecisions("plan-review");
        expect(output).toContain("{\"decision\":\"Plan review (<MODE>): <SCOPE_SUMMARY>\"");
        expect(output).toContain("\"scope\":\"branch\",\"source\":\"skill\",\"confidence\":8}");
        expect(output).toContain("Decision Log write failed; the published Plan remains valid.");
        expect(output).toContain("do not roll back,\nblock, or invalidate the already published Plan.");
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

    test("Plan Design Review reports a failed write and continues its remaining steps", () => {
        expect(genCaptureDecisions("plan-design-review")).toContain("Continue with Dashboard, Review Report, Learning, and Handoff.");
    });
});
