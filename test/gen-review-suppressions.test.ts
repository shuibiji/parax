/**
 * @fileoverview 验证不算评审发现的十类情况、捷径标记的核实和条件不满足时照常报告
 */
import {describe, expect, test} from "bun:test";

import {genReviewSuppressions} from "../scripts/resolvers/gen-review-suppressions.ts";

const OUTPUT = genReviewSuppressions();
// 连续空白换成一个空格后的生成文字
const FLAT = OUTPUT.replace(/\s+/g, " ");

describe("genReviewSuppressions", () => {
    test("lists the ten suppressed patterns", () => {
        for (const item of [
            "**Redundancy that is harmless and aids readability**",
            "**\"Add a comment explaining why this threshold/constant was chosen.\"**",
            "**\"This assertion could be tighter\"**",
            "**Consistency-only changes**",
            "**\"Doesn't handle edge case X\"**",
            "**\"This test exercises several guards at once.\"**",
            "**Thresholds tuned from actual evaluation results**",
            "**Harmless no-ops**",
            "**Anything the diff already addresses.**",
            "**An accepted shortcut marked `parax-shortcut(<decision id>)`**",
        ]) {
            expect(OUTPUT).toContain(item);
        }
    });

    test("honors a shortcut only after its decision is verified active and reports it otherwise", () => {
        expect(FLAT).toContain("First verify it with `bun ${PARAX_ROOT}/bin/parax-decision.ts read-active`: when that id is an active decision, the gap is acknowledged debt, not a completeness gap, and the simplification check honors it too.");
        expect(FLAT).toContain("When the id is missing or no longer active, report the gap normally and point out that the marker has no matching decision.");
    });

    test("reports an instance that fails the stated condition", () => {
        expect(FLAT).toContain("When an instance fails that condition");
        expect(FLAT).toContain("report it, and say what makes this instance different.");
    });
});
