/**
 * @fileoverview 验证跨轮去重的比较对象、只读本分支历史、四个必要条件和去重后的汇总
 */
import {describe, expect, test} from "bun:test";
import {genReviewCrossDedup} from "../scripts/resolvers/gen-review-cross-dedup.ts";

const output = genReviewCrossDedup();
// 连续空白换成一个空格后的生成文字
const flat = output.replace(/\s+/g, " ");

describe("cross-review dedup generator", () => {
    test("reads only this branch's records and does not turn ledger errors into empty history", () => {
        expect(output).toContain("parax-review-log.ts read --branch || exit $?");
        expect(output).toContain("STOP and report it");
        expect(output).toContain("never treat the failure as");
    });

    test("skips silently when there is no usable history", () => {
        expect(flat).toContain("If no prior reviews exist, or none of them carry a `findings` array: skip this step silently.");
    });

    test("compares core-check findings and merged checklist findings, and skips count-only findings fields", () => {
        expect(flat).toContain("Scope: this round's core-check findings and the merged checklist findings (including merged gap re-check results), before Fix-First classification.");
        expect(flat).toContain("a numeric `findings` (as on `codex-review`, `outside-voice`, or `design-review-lite` records) is a count, so skip it.");
    });

    test("requires fingerprint file content and parent plan to match", () => {
        for (const text of ["fingerprint matches", "same file", "stored `file_sha`", "`plan` context matches"]) {
            expect(output).toContain(text);
        }
        expect(output).toContain("Fail OPEN: raise the finding");
    });

    test("states how many findings were suppressed and summarizes the remaining ordinary findings", () => {
        expect(flat).toContain("Print: `Suppressed N findings from prior reviews (previously skipped by user, code unchanged).` Print it only when at least one finding was suppressed.");
        expect(flat).toContain("Output a graded summary header for the ordinary findings that actually remain");
        expect(flat).toContain("Simplification suggestions stay in their own list and are not counted in this header.");
    });

    test("captures working-tree content only for actual skip decisions", () => {
        expect(output).toContain("Take it at skip time, from the working tree");
        expect(output).toContain("Suppressed findings (step 5) are NOT written");
        expect(output).toContain("Only `skipped` drives future suppression");
        expect(output).toContain("the adversarial pass re-raised it");
    });
});
