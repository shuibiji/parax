/**
 * @fileoverview 验证规划展示与通用 Dashboard 的记录归属和准入
 */
import {describe, expect, test} from "bun:test";
import {genReviewDashboard} from "../scripts/resolvers/gen-review-dashboard.ts";

describe("gen-review-dashboard", () => {
    test("generic CASE checks use the actual independent body and current visual targets", () => {
        const output = genReviewDashboard("ship");
        expect(output).toContain("<user>--<branch>-case-<YYYYMMDD>-<HHMMSS>.md");
        expect(output).toContain("Replace only the trailing Plan artifact type");
        expect(output).toContain("not occurrences in the user or branch name");
        expect(output).not.toContain("cases/<plan-stem>/CASE.md");
        expect(output).toContain("both file and reference absent");
        expect(output).toContain("checkCaseShape");
        expect(output).toContain("checkCaseVisualTargets");
        expect(output).toContain("complete current snapshot's approved mockup paths");
        expect(output).not.toContain("DASHBOARD_PLAN_SNAPSHOT.caseReport");
    });
    test("planning Case evidence is informational and does not expand outside aggregation", () => {
        const output = genReviewDashboard("plan-case-review");
        expect(output).toContain("it grants no Ship clearance");
        expect(output).toContain("Case outside results are excluded");
    });


    test.each(["plan-review", "plan-design-review", "plan-eng-review", "plan-case-review"])("%s uses the shared report renderer", (skill) => {
        const output = genReviewDashboard(skill);
        expect(output).toContain('render-report "$PLAN_FILE" || exit $?');
        expect(output).toContain("Display `REVIEW_OUTPUT.dashboard` verbatim");
        expect(output).toContain("A failure stops both outputs");
        expect(output).toContain('`phase:"plan-review"` or `phase:"plan-eng-review"`');
    });
    test("planning Dashboard describes both real design record shapes", () => {
        const output = genReviewDashboard("plan-review");
        expect(output).toContain("Standalone Plan Design Review");
        expect(output).toContain("Autoplan design records display their status and source without fabricated scores");
    });
    test("generic Outside Voice rows respect optional Plan ownership", () => {
        const output = genReviewDashboard("ship");
        expect(output).toContain("Exclude rows\n  bound to another Plan");
        expect(output).toContain("exclude all Plan-bound rows when no Plan is selected");
        expect(output).toContain("Rows without\n  a `plan` field are branch-scoped");
    });
    test("design evidence and standalone rows never grant plan clearance", () => {
        const output = genReviewDashboard("design-review");
        expect(output).toContain("None grants ship clearance");
        expect(output).toContain("Standalone reviews grant no plan-scoped clearance");
        expect(output).toContain('both `implemented: true` and `asserted: true`');
        expect(output).toContain("missing or empty `cases` array is NOT CLEARED");
        expect(output).toContain("STOP and report the concrete");
    });
});
