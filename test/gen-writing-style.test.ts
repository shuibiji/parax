/**
 * @fileoverview 验证写作风格一节对术语首次出现的解释规则
 */
import {describe, expect, test} from "bun:test";

import {genWritingStyle} from "../scripts/resolvers/preamble/gen-writing-style.ts";

// 默认构建的写作风格一节，连续空白换成一个空格
const FLAT = genWritingStyle("default").replace(/\s+/g, " ");

describe("genWritingStyle", () => {
    test("glosses a curated term on its first use in the run, even if the user used it", () => {
        expect(FLAT).toContain("The first time you use a curated term in this skill run, explain it in one short sentence in the user's language, even if the user has already used the term.");
    });

    test("uses the session choice before the startup setting and honors a brief request for one reply", () => {
        expect(FLAT).toContain("## Writing Style (skip the four writing rules if the current message asks for a brief answer or no explanation, if terse answers were chosen for this session, or if no choice was made and the preamble reports `EXPLAIN_LEVEL: terse`)");
        expect(FLAT).toContain("A request for a brief answer or no explanation in the current message applies to that reply only.");
        expect(FLAT).toContain("Otherwise, apply these four rules to AskUserQuestion prompts, replies to the user, and findings");
        expect(FLAT).toContain("When any of these conditions applies, give the answer and include any result the user needs. Leave out optional term definitions, extra discussion of outcomes, and closing notes about user impact.");
    });

    test("leaves question structure to AskUserQuestion Format", () => {
        expect(FLAT).toContain("AskUserQuestion Format defines the structure of a question; these rules guide its wording.");
    });

    test("does not gloss the same term again in the same run", () => {
        expect(FLAT).toContain("On later uses in the same run, leave out the definition.");
    });
});
