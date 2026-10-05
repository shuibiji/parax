/**
 * @fileoverview 验证范围检查的意图来源、待办读取和只报告不阻塞
 */
import {describe, expect, test} from "bun:test";

import {genReviewScopeDrift} from "../scripts/resolvers/gen-review-scope-drift.ts";

const OUTPUT = genReviewScopeDrift();

describe("genReviewScopeDrift", () => {
    test("takes intent from the Plan when there is one", () => {
        expect(OUTPUT).toContain("**Primary:** read plan.md");
    });

    test("reads fallback TODOs only from the parsed check result", () => {
        expect(OUTPUT).toContain("the `open` records\n     returned by `bun ${PARAX_ROOT}/bin/parax-todos.ts check` when it exits `0`");
        expect(OUTPUT).toContain("never read the\n     returned `target` or root `TODOS.md` directly");
    });

    test("stops the scope check instead of skipping a broken TODO source", () => {
        expect(OUTPUT).toContain('exit `3` with `status: "missing"`');
        expect(OUTPUT).toContain("any other exit or malformed JSON stops this scope check");
        expect(OUTPUT).toContain("never skip a broken source or use partial records");
    });

    test("does not report a missing PR", () => {
        expect(OUTPUT).toContain("**No PR is the normal case, not a problem to report.**");
    });

    test("continues when intent cannot be found", () => {
        expect(OUTPUT).toContain("state \"intent unresolvable\" and proceed");
    });

    test("treats an unresolved base as an unavailable diff", () => {
        expect(OUTPUT).toContain("If it printed `BASE_UNRESOLVED` the base could not be resolved, so the branch diff is\n   UNAVAILABLE — not empty.");
    });

    test("reports without gating the review", () => {
        expect(OUTPUT).toContain("Scope Check: [CLEAN / DRIFT DETECTED / REQUIREMENTS MISSING]");
        expect(OUTPUT).toContain("do NOT carry them into\n   the findings table or the Verdict Gate count.");
    });
});
