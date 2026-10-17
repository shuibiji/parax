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

    test("reports saved learnings only from successful writes or confirmed readback", () => {
        expect(OUTPUT).toContain("| bun ${PARAX_ROOT}/bin/parax-learning.ts log");
        expect(OUTPUT).toContain("\"type\":\"operational\"");
        expect(OUTPUT).toContain("Exit zero confirms that the command saved the learning");
        expect(OUTPUT).toContain("Report saved or not saved only when the actual result is confirmed");
        expect(OUTPUT).toContain("report saving as unconfirmed");
        expect(OUTPUT).toContain("A limited search with no match does not prove absence");
        expect(OUTPUT).toContain("Keep the original error even when readback confirms saving");
        expect(OUTPUT).toContain("Do not automatically repeat the write");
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
