/**
 * @fileoverview 验证 Plan 字段表与 Plan 代码的字段和标题一致
 */
import {describe, expect, test} from "bun:test";

import {INDEPENDENT_REVIEW_EVIDENCE_HEADING, PLAN_BASE_SECTION_FIELDS} from "../lib/plan-artifact.ts";
import {genPlanSections} from "../scripts/resolvers/gen-plan-sections.ts";

const OUTPUT = genPlanSections();

describe("genPlanSections", () => {
    test("matches the Plan fields, headings and order", () => {
        const rows = [...OUTPUT.matchAll(/^\| \d+ \| `(\w+)` \| `(## [^`]+)` \|/gm)].map((match) => [match[1], match[2]]);
        const independentIndex = rows.findIndex(([field]) => field === "independentReviewEvidence");
        expect(rows[independentIndex]).toEqual(["independentReviewEvidence", INDEPENDENT_REVIEW_EVIDENCE_HEADING]);
        expect(rows[independentIndex - 1]?.[0]).toBe("premises");
        const base = rows.filter(([field]) => field !== "independentReviewEvidence");
        expect(base).toEqual(PLAN_BASE_SECTION_FIELDS.map(([field, heading]) => [field, heading]));
    });

    test("uses null for empty fields and forbids placeholders", () => {
        expect(OUTPUT).toContain("Pass a non-empty string when a field has confirmed content and `null` when it does not.");
        expect(OUTPUT).toContain("Do not invent content, emit empty sections, or use placeholders such as `None.`.");
    });
});
