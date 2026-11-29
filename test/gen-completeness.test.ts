/**
 * @fileoverview 验证做完整一节的打分含义、不打分说明和 Sol 限定范围版本
 */
import {describe, expect, test} from "bun:test";

import {genCompleteness} from "../scripts/resolvers/preamble/gen-completeness.ts";

const OUTPUT = genCompleteness();
const SOL = genCompleteness("gpt-5.6-sol");

/**
 * 把连续空白换成一个空格，检查不受换行位置影响
 * @param value 生成的文字
 */
function flat(value: string): string {
    return value.replace(/\s+/g, " ");
}

describe("genCompleteness", () => {
    test("defines the completeness scores when coverage differs", () => {
        expect(flat(OUTPUT)).toContain("When options differ in coverage, include `Completeness: X/10` (10 = all edge cases, 7 = happy path, 3 = shortcut).");
        expect(OUTPUT).toContain("Do not fabricate scores.");
    });

    test("uses the fixed note when options differ in kind", () => {
        for (const output of [OUTPUT, SOL]) {
            expect(output).toContain("`Note: options differ in kind, not coverage — no completeness score.`");
        }
    });

    test("keeps the simplest sufficient solution complete without unrelated work", () => {
        expect(flat(OUTPUT)).toContain("Use the simplest solution that covers every confirmed behavior, edge case, and error path within the agreed scope, and test them all.");
        expect(OUTPUT).toContain("Skip checks and fallbacks for imagined failures.");
        expect(OUTPUT).toContain("Report out-of-scope work, such as a rewrite or migration, without implementing it.");
    });

    test("Sol keeps the user's boundary, reports adjacent work and scores inside the boundary", () => {
        expect(flat(SOL)).toContain("The requested target, allowed files or systems, and acceptance criteria are the boundary.");
        expect(flat(SOL)).toContain("Within it, cover the relevant tests, edge cases, and error paths.");
        expect(SOL).toContain("Skip checks and fallbacks for imagined failures.");
        expect(flat(SOL)).toContain("Related but unnecessary refactors, extra hardening, cleanup, and migrations are separate scope: report them, do not implement them.");
        expect(flat(SOL)).toContain("(10 = all relevant in-scope edge cases, 7 = happy path, 3 = shortcut)");
        expect(flat(SOL)).toContain("Do not fabricate scores or widen the boundary to raise one.");
        expect(genCompleteness("gpt")).toBe(OUTPUT);
    });
});
