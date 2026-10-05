/**
 * @fileoverview 验证写作风格的跳过条件和四条规则
 */
import {describe, expect, test} from "bun:test";

import {genWritingStyle} from "../scripts/resolvers/preamble/gen-writing-style.ts";

const OUTPUT = genWritingStyle();

describe("genWritingStyle", () => {
    test("states when the section is skipped", () => {
        expect(OUTPUT.split("\n")[0]).toBe(
            "## Writing Style (skip entirely if `EXPLAIN_LEVEL: terse` appears in the preamble echo OR the user's current message explicitly requests terse / no-explanations output)",
        );
    });

    test("explains terms only when it helps", () => {
        expect(OUTPUT).toContain("Explain a curated term on first use only when the user may not know it or ambiguity would matter.");
        expect(OUTPUT).toContain("Do not explain a term merely because the\n  user used it.");
    });

    test("frames questions and decisions by user outcome", () => {
        expect(OUTPUT).toContain("Frame questions in outcome terms");
        expect(OUTPUT).toContain("Close decisions with user impact");
    });

    test("terse mode drops glosses and the outcome layer", () => {
        expect(OUTPUT).toContain("- Terse mode (EXPLAIN_LEVEL: terse): no glosses, no outcome-framing layer, shorter responses.");
    });
});
