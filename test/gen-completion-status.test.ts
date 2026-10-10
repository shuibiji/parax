/**
 * @fileoverview 验证完成状态、经验记录和评审页脚三节
 */
import {describe, expect, test} from "bun:test";

import {genCompletionStatus} from "../scripts/resolvers/preamble/gen-completion-status.ts";

const OUTPUT = genCompletionStatus();

describe("genCompletionStatus", () => {
    test("reports one of four statuses with execution evidence", () => {
        for (const status of ["**DONE**", "**DONE_WITH_CONCERNS**", "**BLOCKED**", "**NEEDS_CONTEXT**"]) {
            expect(OUTPUT).toContain(status);
        }
        expect(OUTPUT).toContain("Completion requires evidence from actual execution");
    });

    test("escalates with a fixed format", () => {
        expect(OUTPUT).toContain("Format: `STATUS`, `REASON`, `ATTEMPTED`, `RECOMMENDATION`.");
    });

    test("logs learnings through the learning command and requires exit zero", () => {
        expect(OUTPUT).toContain("| bun ${PARAX_ROOT}/bin/parax-learning.ts log");
        expect(OUTPUT).toContain("\"type\":\"operational\"");
        expect(OUTPUT).toContain("The command must exit zero before a learning is reported as saved.");
    });

    test("states an empty result when nothing was learned", () => {
        expect(OUTPUT).toContain("\"No durable learnings this session\"");
    });

    test("the footer names the review entry points and the report order", () => {
        expect(OUTPUT).toContain("`/plan-review`, `/plan-design-review`, `/plan-eng-review`, `/plan-case-review`, and `/codex review`");
        expect(OUTPUT).toContain("`## PARAX REVIEW REPORT` is the final second-level section");
        expect(OUTPUT).toContain("there is no `## PARAX CASE REPORT` node");
    });
});
