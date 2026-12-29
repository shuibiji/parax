/**
 * @fileoverview 验证 Plan 字段表与 Plan 代码的字段和标题一致
 */
import {describe, expect, test} from "bun:test";

import {INDEPENDENT_REVIEW_EVIDENCE_HEADING, PLAN_BASE_SECTION_FIELDS} from "../lib/services/plan.ts";
import {genPlanSections} from "../scripts/resolvers/gen-plan-sections.ts";

const OUTPUT = genPlanSections();

describe("genPlanSections", () => {
    test("matches the Plan fields, headings and order", () => {
        const rows: ReadonlyArray<readonly (string | undefined)[]> = [...OUTPUT.matchAll(/^\| \d+ \| `(\w+)` \| `(## [^`]+)` \|/gm)].map((match) => [match[1], match[2]]);
        expect(rows).toEqual([
            ...PLAN_BASE_SECTION_FIELDS.slice(0, 6),
            ["independentReviewEvidence", INDEPENDENT_REVIEW_EVIDENCE_HEADING],
            ...PLAN_BASE_SECTION_FIELDS.slice(6),
        ]);
    });

    test("records each explicitly rejected approach on one line with its reason if given", () => {
        expect(OUTPUT).toMatch(/`approachesConsidered`.*user explicitly ruled out.*one line to name it, mark it as rejected, and include the reason if one was given/);
    });

    test("keeps the review with the user's premise decisions and orders the next build tasks", () => {
        expect(OUTPUT).toContain("| `## Independent Review Evidence` | The one usable optional review and the user's decision on each premise it challenged |");
        expect(OUTPUT).toContain("| `## Next Steps` | Concrete implementation tasks in order |");
    });

    test("uses null for empty or redundant fields and forbids placeholders", () => {
        const flat = OUTPUT.replace(/\s+/g, " ");
        expect(flat).toContain("Pass `null` when a field has no confirmed content or only restates what is already settled; otherwise, pass a non-empty string.");
        expect(flat).toContain("Give each confirmed decision its own bullet; keep any reason the user gave and always include the rationale for policy decisions.");
        expect(OUTPUT).toContain("Do not invent content, emit empty sections, or use placeholders such as `None.`.");
        expect(flat).toContain("TypeScript omits `null` fields and renders every present section in the fixed order, including fields that gain content in a later revision.");
        expect(flat).toContain("TypeScript owns the formal reference, readable key, metadata, Markdown headings, heading order, and publication transaction.");
    });
});
