/**
 * @fileoverview 验证计划中的评审与 CASE 生成章节顺序
 */
import {describe, expect, test} from "bun:test";
import {
    CASE_REPORT_HEADING,
    REVIEW_REPORT_HEADING,
    checkPlanArtifactShape,
    extractCaseReport,
    replaceCaseReport,
    replaceReviewReport,
} from "../lib/plan-artifact.ts";

const PLAN = `# Plan

## Problem Statement
Build the behavior.

${REVIEW_REPORT_HEADING}

| Runs | Status | Findings |
|---|---|---|
| 1 | clean | none |

NO UNRESOLVED DECISIONS
`;

const CASE_A = `### S1: Existing behavior
Given an existing record
When the user reads it
Then the service returns HTTP 200`;

const CASE_B = `### S1: Missing behavior
Given no matching record
When the user reads it
Then the service returns HTTP 404`;

describe("embedded plan CASE sections", () => {
    test("extracts only the terminal CASE body", () => {
        const text = replaceCaseReport(PLAN, CASE_A);
        expect(extractCaseReport(text)).toBe(`${CASE_A}\n`);
        expect(text).toContain(`${REVIEW_REPORT_HEADING}\n\n| Runs`);
        expect(text.indexOf(REVIEW_REPORT_HEADING)).toBeLessThan(text.indexOf(CASE_REPORT_HEADING));
        expect(checkPlanArtifactShape(text)).toEqual([]);
    });

    test("replaces the current CASE without retaining the old body", () => {
        const first = replaceCaseReport(PLAN, CASE_A);
        const second = replaceCaseReport(first, CASE_B);
        expect(second.match(/^## PARAX CASE REPORT$/gm)).toHaveLength(1);
        expect(second).not.toContain("Existing behavior");
        expect(extractCaseReport(second)).toBe(`${CASE_B}\n`);
        expect(checkPlanArtifactShape(second)).toEqual([]);
    });

    test("keeps the review report immediately before CASE when rewriting either section", () => {
        const malformedOrder = `# Plan\n\n${REVIEW_REPORT_HEADING}\n\nold review\n\n## Notes\nlate notes\n`;
        const withCase = replaceCaseReport(malformedOrder, CASE_A);
        expect(withCase).toMatch(/## Notes\nlate notes\n\n## PARAX REVIEW REPORT\n\nold review\n\n## PARAX CASE REPORT/);

        const rewritten = replaceReviewReport(withCase, "new review\n\nNO UNRESOLVED DECISIONS");
        expect(rewritten).not.toContain("old review");
        expect(rewritten).toMatch(/## PARAX REVIEW REPORT\n\nnew review\n\nNO UNRESOLVED DECISIONS\n\n## PARAX CASE REPORT/);
        expect(extractCaseReport(rewritten)).toBe(`${CASE_A}\n`);
        expect(checkPlanArtifactShape(rewritten)).toEqual([]);
    });

    test("ignores special headings inside Markdown fences", () => {
        const fenced = `# Plan\n\n## Notes\n\n\`\`\`markdown\n${CASE_REPORT_HEADING}\n### S0: Example only\n\`\`\`\n`;
        expect(extractCaseReport(fenced)).toBeNull();
        expect(checkPlanArtifactShape(fenced)).toEqual([]);
        expect(extractCaseReport(replaceCaseReport(fenced, CASE_A))).toBe(`${CASE_A}\n`);
    });

    test("reports duplicate and misplaced generated sections", () => {
        const duplicate = `${PLAN}\n${CASE_REPORT_HEADING}\n\n${CASE_A}\n\n${CASE_REPORT_HEADING}\n\n${CASE_B}\n`;
        expect(checkPlanArtifactShape(duplicate)).toContain("PARAX CASE REPORT appears 2 times");

        const trailing = `${PLAN}\n${CASE_REPORT_HEADING}\n\n${CASE_A}\n\n## Notes\nlate\n`;
        expect(checkPlanArtifactShape(trailing)).toContain("PARAX CASE REPORT must be the final second-level section");
    });
});
