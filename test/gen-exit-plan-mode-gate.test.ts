/**
 * @fileoverview 验证退出计划模式前的自查在规划评审和通用版的差异
 */
import {describe, expect, test} from "bun:test";

import {genExitPlanModeGate} from "../scripts/resolvers/gen-exit-plan-mode-gate.ts";

describe("genExitPlanModeGate", () => {
    test("Case uses the generic writer with the shared planning report checks", () => {
        const output = genExitPlanModeGate("plan-case-review");
        expect(output).toContain("Confirm `parax-review-log.ts write` succeeded");
        expect(output).toContain('render-report "$PLAN_FILE"');
        expect(output).toContain("there is no\n   `## PARAX CASE REPORT` node");
        expect(output).not.toContain("before the optional CASE heading");
    });

    test("each planning review names its own ledger writer", () => {
        expect(genExitPlanModeGate("plan-eng-review")).toContain("Confirm `parax-review-log.ts write` succeeded");
        expect(genExitPlanModeGate("plan-review")).toContain("Confirm `parax-review-log.ts write-plan-review \"$PLAN_FILE\"` succeeded");
        expect(genExitPlanModeGate("plan-design-review")).toContain("Confirm `parax-review-log.ts write-plan-design-review \"$PLAN_FILE\"` succeeded");
    });

    test("planning reviews require the rendered report and its status line", () => {
        const output = genExitPlanModeGate("plan-review");
        expect(output).toContain("exactly `NO UNRESOLVED DECISIONS` or `UNRESOLVED DECISIONS: N`");
        expect(output).toContain("`parax-review-log.ts render-report \"$PLAN_FILE\"` succeeded");
        expect(output).toContain("`REVIEW_OUTPUT.dashboard` was displayed before `REVIEW_OUTPUT.reportPath` was published");
    });

    test("the general version skips every check without a selected Plan", () => {
        const output = genExitPlanModeGate("codex");
        expect(output).toContain("the exact unbolded `NO UNRESOLVED DECISIONS`");
        expect(output).toContain("If no plan was selected (for\n   example, a standalone `/codex consult` against a diff), all six plan-scoped checks\n   short-circuit.");
    });

    test("a broken ledger blocks exit in both versions", () => {
        for (const skill of ["plan-review", "codex"]) {
            expect(genExitPlanModeGate(skill)).toContain("it is never equivalent to an empty history");
        }
    });
});
