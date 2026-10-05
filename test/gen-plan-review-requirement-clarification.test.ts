/**
 * @fileoverview 验证 Plan Review 借用 /plan 需求梳理的范围和写回方式
 */
import {describe, expect, test} from "bun:test";
import {readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";

import {genPlanReviewRequirementClarification} from "../scripts/resolvers/gen-plan-review-requirement-clarification.ts";

const ROOT = join(import.meta.dir, "..");
const OUTPUT = genPlanReviewRequirementClarification();

/**
 * 读取生成后的 /plan 主文件和全部分段
 */
function planText(): string {
    const sections = join(ROOT, "skills", "plan", "sections");
    return [readFileSync(join(ROOT, "skills", "plan", "SKILL.md"), "utf8")]
        .concat(readdirSync(sections).filter((name) => name.endsWith(".md")).map((name) => readFileSync(join(sections, name), "utf8")))
        .join("\n");
}

describe("genPlanReviewRequirementClarification", () => {
    test("does not ask again after a decline", () => {
        expect(OUTPUT).toContain("If the user declines,\ncontinue this Plan Review from the current evidence and do not ask again during this run.");
    });

    test("continues without inventing rules when /plan cannot be loaded", () => {
        expect(OUTPUT).toContain("If that file cannot be loaded, state that Plan clarification is\nunavailable and continue this review from the current `PLAN_TEMP`; never invent the missing Plan rules.");
    });

    test("lists the seven phases in order and each heading exists once in /plan", () => {
        const names = [...OUTPUT.matchAll(/^\d\. `(Phase [^`]+)`$/gm)].map((match) => match[1]!);
        expect(names).toEqual([
            "Phase 1: Context Gathering",
            "Phase 2: Requirement Clarification",
            "Phase 2.5: Related Plan Discovery",
            "Phase 2.75: External Practices",
            "Phase 3: Premise Challenge",
            "Phase 4: Alternatives Generation",
            "Phase 4.5: Plan Synthesis",
        ]);
        const text = planText();
        for (const name of names) {
            expect(text.match(new RegExp(`^#{2,4} ${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "gm"))?.length).toBe(1);
        }
    });

    test("skips publication, handoff and the shared parts", () => {
        expect(OUTPUT).toContain("Skip the Plan Skill's Preamble, Prior Decisions, Prior Learnings, independent review, formal Plan write,\npublication, Decision Log, Learning, Exit, Handoff, and next-step recommendation.");
    });

    test("never replaces the current Plan", () => {
        expect(OUTPUT).toContain("this nested run cannot replace `PLAN_FILE`, create a successor Plan, or change\nthe current Plan's identity.");
    });

    test("writes back only fields that actually changed", () => {
        expect(OUTPUT).toContain("containing only fields whose confirmed non-empty string value actually\nchanged.");
        expect(OUTPUT).toContain("An empty difference means no update command is needed.");
    });

    test("updates the current revision and reads it back", () => {
        expect(OUTPUT).toContain("bun ${PARAX_ROOT}/bin/parax-plan.ts update-base \"$PLAN_TEMP\" < \"$PLAN_BASE_UPDATE_INPUT\" || exit $?");
        expect(OUTPUT).toContain("bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision \"$PLAN_TEMP\" || exit $?");
    });

    test("stops and keeps the files when the update fails", () => {
        expect(OUTPUT).toContain("A failed update or strict readback stops the workflow and preserves `PLAN_TEMP` plus\nthe staged JSON for diagnosis.");
    });
});
