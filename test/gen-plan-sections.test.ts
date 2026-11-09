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

    test("keeps the review with the user's premise decisions and orders the next build tasks", () => {
        expect(OUTPUT).toContain("| `## Independent Review Evidence` | The one usable optional review and the user's decision on each premise it challenged |");
        expect(OUTPUT).toContain("| `## Next Steps` | Concrete implementation tasks in order: what to build first, second, and third |");
    });

    test("uses null for empty or redundant fields and forbids placeholders", () => {
        const flat = OUTPUT.replace(/\s+/g, " ");
        expect(flat).toContain("Pass `null` when a field has no confirmed content or only restates what is already settled; otherwise, pass a non-empty string.");
        expect(OUTPUT).toContain("Do not invent content, emit empty sections, or use placeholders such as `None.`.");
        expect(flat).toContain("TypeScript omits `null` fields and renders every present section in the fixed order, including fields that gain content in a later revision.");
        expect(flat).toContain("TypeScript owns the formal path, filename, metadata, Markdown headings, heading order, and publication transaction.");
    });
});
