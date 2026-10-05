/**
 * @fileoverview 验证完整性一节的分数和说明句
 */
import {describe, expect, test} from "bun:test";

import {genCompleteness} from "../scripts/resolvers/preamble/gen-completeness.ts";

const OUTPUT = genCompleteness();

describe("genCompleteness", () => {
    test("defines the completeness scores", () => {
        expect(OUTPUT).toContain("include `Completeness: X/10` (10 = all edge\ncases, 7 = happy path, 3 = shortcut).");
    });

    test("uses the fixed note when options differ in kind", () => {
        expect(OUTPUT).toContain("`Note: options differ in kind, not coverage — no completeness score.`");
    });

    test("keeps the simplest sufficient solution complete", () => {
        expect(OUTPUT).toContain("The simplest sufficient solution and complete implementation are compatible.");
    });
});
