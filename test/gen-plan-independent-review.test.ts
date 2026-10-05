/**
 * @fileoverview 验证 /plan 可选独立复核的两条路径和结果处理
 */
import {describe, expect, test} from "bun:test";

import type {BuildContext} from "../scripts/resolvers/index.ts";
import {genPlanIndependentReview} from "../scripts/resolvers/gen-plan-independent-review.ts";
import {FILESYSTEM_BOUNDARY} from "../scripts/resolvers/gen-planning-voice-protocol.ts";

/**
 * 构造指定宿主的最小构建上下文
 * @param hostName 宿主名称
 */
function context(hostName: string): BuildContext {
    return {skillName: "plan", tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin/", hostName};
}

const OUTPUT = genPlanIndependentReview(context("claude"));

describe("genPlanIndependentReview", () => {
    test("is empty on the Codex host", () => {
        expect(genPlanIndependentReview(context("codex"))).toBe("");
    });

    test("records null when the user declines", () => {
        expect(OUTPUT).toContain("If they decline, set `independentReviewEvidence` to `null` and continue to\nPhase 4.");
    });

    test("runs Codex read-only with a timeout and cleans up", () => {
        expect(OUTPUT).toContain("> " + FILESYSTEM_BOUNDARY.replace(/\n/g, "\n> "));
        expect(OUTPUT).toContain("(`timeout: 300000`)");
        expect(OUTPUT).toContain("-s read-only -c 'model_reasoning_effort=\"high\"' -c 'web_search=\"cached\"'");
        expect(OUTPUT).toContain("rm -f -- \"$PROMPT_FILE\" \"$ERR_FILE\"");
    });

    test("falls back to a fresh Claude and then to null", () => {
        expect(OUTPUT).toContain("dispatch one fresh Claude subagent with the Agent tool and the same prompt.");
        expect(OUTPUT).toContain("say that the independent review is unavailable, set `independentReviewEvidence` to\n`null`, and continue to Phase 4.");
    });

    test("shows the result, summarizes it and leaves premises to the user", () => {
        expect(OUTPUT).toContain("`SECOND OPINION (Codex):` or `SECOND OPINION (Claude subagent):`");
        expect(OUTPUT).toContain("never treat the reviewer's opinion as the user's decision.");
    });
});
