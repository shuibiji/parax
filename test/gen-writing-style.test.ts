/**
 * @fileoverview 验证写作风格一节对术语首次出现的解释规则
 */
import {describe, expect, test} from "bun:test";

import {genWritingStyle} from "../scripts/resolvers/preamble/gen-writing-style.ts";

// 默认构建的写作风格一节，连续空白换成一个空格
const FLAT = genWritingStyle("default").replace(/\s+/g, " ");

describe("genWritingStyle", () => {
    test("glosses a curated term on its first use in the run, even if the user used it", () => {
        expect(FLAT).toContain("Gloss each curated term the first time it appears in this skill run, in one short sentence in the user's language, even if the user used the term.");
    });

    test("terse mode or a terse request skips the section and its extra explanations", () => {
        expect(FLAT).toContain("## Writing Style (skip entirely if `EXPLAIN_LEVEL: terse` appears in the preamble echo OR the user's current message explicitly requests terse / no-explanations output)");
        expect(FLAT).toContain("if the current message asks for terse / no explanations / just the answer, skip this section.");
        expect(FLAT).toContain("Terse mode (EXPLAIN_LEVEL: terse): no glosses, no outcome-framing layer, no decision-impact closers; give the answer and the necessary result.");
    });

    test("does not gloss the same term again in the same run", () => {
        expect(FLAT).toContain("Later uses in the same run need no gloss.");
    });
});
