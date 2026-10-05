/**
 * @fileoverview 验证跨轮去重的四个必要条件和严格账本读取
 */
import {describe, expect, test} from "bun:test";
import {genReviewCrossDedup} from "../scripts/resolvers/gen-review-cross-dedup.ts";

const output = genReviewCrossDedup();

describe("cross-review dedup generator", () => {
    test("does not turn ledger errors into empty history", () => {
        expect(output).toContain("parax-review-log.ts read || exit $?");
        expect(output).toContain("STOP and report it");
        expect(output).toContain("never treat the failure as");
    });
    test("requires fingerprint file content and parent plan to match", () => {
        for (const text of ["fingerprint matches", "same file", "stored `file_sha`", "`plan` context matches"]) {
            expect(output).toContain(text);
        }
        expect(output).toContain("Fail OPEN: raise the finding");
        expect(output).toContain("Do NOT fall back");
    });
    test("captures working-tree content only for actual skip decisions", () => {
        expect(output).toContain("Take it at skip time, from the working tree");
        expect(output).toContain("Suppressed findings (step 5) are NOT written");
        expect(output).toContain("Only `skipped` drives future suppression");
        expect(output).toContain("the adversarial pass re-raised it");
    });
});
