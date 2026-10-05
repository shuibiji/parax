/**
 * @fileoverview 验证不算评审发现的八类情况及其条件
 */
import {describe, expect, test} from "bun:test";

import {genReviewSuppressions} from "../scripts/resolvers/gen-review-suppressions.ts";

const OUTPUT = genReviewSuppressions();

describe("genReviewSuppressions", () => {
    test("lists the eight suppressed patterns", () => {
        for (const item of [
            "**Redundancy that is harmless and aids readability**",
            "**\"Add a comment explaining why this threshold/constant was chosen.\"**",
            "**\"This assertion could be tighter\"**",
            "**Consistency-only changes**",
            "**\"Doesn't handle edge case X\"**",
            "**\"This test exercises several guards at once.\"**",
            "**Harmless no-ops**",
            "**Anything the diff already addresses.**",
        ]) {
            expect(OUTPUT).toContain(item);
        }
    });

    test("reports an instance that fails the stated condition", () => {
        expect(OUTPUT).toContain("When an instance fails that condition");
        expect(OUTPUT).toContain("report it, and say what makes this\ninstance different.");
    });
});
