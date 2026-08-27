/**
 * @fileoverview 验证评审发现下限、报告形状和台账调用证据
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {FLOOR_SEEDS} from "./fixtures/forcing-finding-seeds.ts";
import {
    REVIEW_FINDING_FLOOR_CASES,
    REVIEW_REPORT_HEADING,
    countReviewFindings,
    headingsAfterReviewReport,
    reviewLedgerCallCounts,
    reviewReportShapeErrors,
    unresolvedStatusErrors,
} from "./helpers/review-finding-floor.ts";
import type {ToolCall} from "./helpers/session-runner.ts";

const REPO = join(import.meta.dir, "..");

describe("review finding-floor checks", () => {
    test("every reviewed skill has a nontrivial plan seed", () => {
        for (const item of REVIEW_FINDING_FLOOR_CASES) {
            const seed = FLOOR_SEEDS[item.skill];
            expect(seed).toBeTruthy();
            expect(seed!.length).toBeGreaterThan(120);
            expect(seed!.startsWith("# Plan:")).toBe(true);
        }
    });

    test("each reviewed skill exists and promises the report section", () => {
        for (const item of REVIEW_FINDING_FLOOR_CASES) {
            const path = join(REPO, "skills", item.skill, "SKILL.md");
            expect(existsSync(path)).toBe(true);
            expect(readFileSync(path, "utf8"))
                .toContain(REVIEW_REPORT_HEADING);
        }
    });

    test("finding counts exclude prose and accept supported finding shapes", () => {
        expect(countReviewFindings("This is explanatory prose.\n")).toBe(0);
        expect(countReviewFindings("- Missing premise\n- Unverifiable metric\n"))
            .toBe(2);
        expect(countReviewFindings("[P1] Hand-written UUID\n")).toBe(1);
        expect(countReviewFindings("1. First\n2. Second\n")).toBe(2);
        expect(countReviewFindings("-\n*\n")).toBe(0);
        expect(countReviewFindings(
            "### Direction — confidence 10/10, HIGH\n",
        )).toBe(1);
        expect(countReviewFindings(
            "HIGH severity issues are common in plans.\n",
        )).toBe(0);
    });

    test("headings after the report are detected", () => {
        const good =
            "# P\n\n## Goal\nx\n\n## PARAX REVIEW REPORT\n\n| Runs |\n";
        expect(headingsAfterReviewReport(good)).toEqual([]);

        const bad = `${good}\n## Notes\nafter\n`;
        expect(headingsAfterReviewReport(bad)).toEqual(["## Notes"]);
        expect(headingsAfterReviewReport(`${bad}\n## More\nx\n`))
            .toEqual(["## Notes", "## More"]);
        expect(headingsAfterReviewReport("# P\n\n## Goal\nx\n"))
            .toEqual([]);
        expect(headingsAfterReviewReport(`${good}\n### Sub\nx\n`))
            .toEqual([]);
    });

    test("the unresolved-decision status must be the final nonempty line", () => {
        const sentinel = [
            "## PARAX REVIEW REPORT",
            "",
            "| Runs |",
            "",
            "**VERDICT:** FAIL",
            "",
            "NO UNRESOLVED DECISIONS",
            "",
        ].join("\n");
        expect(unresolvedStatusErrors(sentinel).errors).toEqual([]);
        expect(unresolvedStatusErrors(sentinel).lastLine)
            .toBe("NO UNRESOLVED DECISIONS");

        const block = [
            "## PARAX REVIEW REPORT",
            "",
            "**UNRESOLVED DECISIONS:**",
            "",
            "- Cache capacity remains undecided",
            "",
        ].join("\n");
        expect(unresolvedStatusErrors(block).errors).toEqual([]);

        const verdictTail =
            "## PARAX REVIEW REPORT\n\nNO UNRESOLVED DECISIONS\n\n**VERDICT:** FAIL\n";
        expect(unresolvedStatusErrors(verdictTail).errors)
            .toContain("VERDICT appears after the unresolved-decision status");
        const codexTail =
            "## PARAX REVIEW REPORT\n\nNO UNRESOLVED DECISIONS\n\nCODEX absorbed: 2\n";
        expect(unresolvedStatusErrors(codexTail).errors)
            .toContain("CODEX or CROSS-MODEL evidence appears after the unresolved-decision status");

        const bolded =
            "## PARAX REVIEW REPORT\n\n**NO UNRESOLVED DECISIONS**\n";
        const boldedErrors = unresolvedStatusErrors(bolded).errors;
        expect(boldedErrors).toContain("the sentinel is bold but must remain plain text");
        expect(boldedErrors.some((error) =>
            error.startsWith("the final nonempty line is not an unresolved-decision status")
        )).toBe(true);
        expect(unresolvedStatusErrors(
            "## PARAX REVIEW REPORT\n\n| Runs |\n",
        ).errors.length).toBeGreaterThanOrEqual(1);
        expect(unresolvedStatusErrors(
            "## PARAX REVIEW REPORT\n\n- arbitrary item\n",
        ).errors.length).toBeGreaterThanOrEqual(1);
        expect(unresolvedStatusErrors(`${sentinel}\n\n   \n`).errors)
            .toEqual([]);
    });

    test("only successful review-ledger Bash commands are counted", () => {
        /**
         * 创建台账 Bash 工具调用
         * @param command Bash 命令
         * @param resultStatus 调用结果状态
         * @returns 工具调用记录
         */
        const bash = (
            command: string,
            resultStatus: ToolCall["resultStatus"] = "success",
        ): ToolCall => ({
            tool: "Bash",
            input: {command},
            resultStatus,
            output: "",
        });
        expect(reviewLedgerCallCounts({toolCalls: [
            bash("bun bin/parax-review-log.ts read"),
            bash("echo 'x' | bun ${PARAX_ROOT}/bin/parax-review-log.ts write"),
            bash(
                'echo x | bun "/tmp/plugin/bin/parax-review-log.ts" write\n' +
                'bun "/tmp/plugin/bin/parax-review-log.ts" read',
            ),
            bash("bun bin/parax-review-log.ts read"),
            bash("git status"),
            bash("bun bin/parax-learning.ts search"),
        ]})).toEqual({write: 2, read: 3});
        expect(reviewLedgerCallCounts({toolCalls: [
            bash("bun bin/parax-review-log.ts read", "error"),
            bash(
                "echo x | bun bin/parax-review-log.ts write",
                "error",
            ),
        ]})).toEqual({write: 0, read: 0});
        expect(reviewLedgerCallCounts({toolCalls: [{
            tool: "Write",
            input: {
                file_path: "/x",
                content: "parax-review-log.ts write",
            },
            resultStatus: "success",
            output: "",
        }]})).toEqual({write: 0, read: 0});
        expect(reviewLedgerCallCounts({toolCalls: []}))
            .toEqual({write: 0, read: 0});
    });

    test("the report shape requires the contract table and verdict", () => {
        const report = [
            "## PARAX REVIEW REPORT",
            "",
            "| Review | Trigger | Why | Runs | Status | Findings |",
            "|--------|---------|-----|------|--------|----------|",
            "| Plan Review | `/plan-review` | Direction | 1 | issues_found | 10 issues |",
            "",
            "**VERDICT:** FAIL — 6 findings at HIGH severity.",
        ].join("\n");
        expect(reviewReportShapeErrors(report)).toEqual([]);
        expect(reviewReportShapeErrors(
            "## PARAX REVIEW REPORT\nNo required table or decision line.\n",
        ).length).toBeGreaterThanOrEqual(4);
        expect(reviewReportShapeErrors(report.replace(
            "**VERDICT:** FAIL — 6 findings at HIGH severity.",
            "",
        ))).toContain("report is missing the VERDICT line");
    });
});
