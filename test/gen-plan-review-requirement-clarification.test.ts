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

    test("lists the borrowed phases in order and each heading exists once in /plan", () => {
        const names = [...OUTPUT.matchAll(/^\d\. `(Phase [^`]+)`$/gm)].map((match) => match[1]!);
        expect(names).toEqual([
            "Phase 1: Context Gathering",
            "Phase 2: Requirement Clarification",
            "Phase 2.5: Related Plan Discovery",
            "Phase 2.75: External Practices",
            "Phase 3: Premise Challenge",
            "Phase 4: Alternatives Generation",
            "Phase 4.5: Plan Synthesis",
            "Phase 5: Formal Plan",
        ]);
        const text = planText();
        for (const name of names) {
            expect(text.match(new RegExp(`^#{2,4} ${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "gm"))?.length).toBe(1);
        }
    });

    test("skips publication, handoff and the shared parts", () => {
        expect(OUTPUT).toContain("Skip the Plan Skill's Preamble, Prior Decisions, Prior Learnings, standalone Plan write,\npublication, Decision Log, Learning, Exit, Handoff, and next-step recommendation.");
    });

    test("retains the existing independent and draft reviews", () => {
        const independent = OUTPUT.indexOf("Independent Review (optional)");
        expect(independent).toBeGreaterThan(OUTPUT.indexOf("Phase 3: Premise Challenge"));
        expect(independent).toBeLessThan(OUTPUT.indexOf("Phase 4: Alternatives Generation"));
        expect(OUTPUT).toContain("five checks, at most three rounds");
        expect(OUTPUT).toContain("do not add a fourth round");
        expect(OUTPUT).toContain("read the complete plan-writing Section");
    });

    test("keeps nested decisions and publication with the parent", () => {
        expect(OUTPUT).toContain("Accept adopts this candidate; it does not publish the Plan");
        expect(OUTPUT).toContain("Autoplan's single final business gate");
        expect(OUTPUT).toContain("public permissions still apply");
        expect(OUTPUT).toContain("continue the original Foundation Analysis");
    });

    test("merges real review evidence without erasing unrelated concerns", () => {
        expect(OUTPUT).toContain("`independentReviewEvidence` and `reviewerConcerns`");
        expect(OUTPUT).toContain("preserve the existing evidence");
        expect(OUTPUT).toContain("Decision Audit Trail");
        expect(OUTPUT).toContain("Do not include `null`");
    });

    test("records adopted review statistics only after parent publication", () => {
        expect(OUTPUT).toContain("Only after the parent publishes and strictly reads the same formal Plan");
        expect(OUTPUT).toContain("parax-spec-review.ts write plan");
        expect(OUTPUT).toContain("No usable result, no adopted candidate, or no formal publication means no statistic");
        expect(OUTPUT).toContain("best-effort");
    });

    test("keeps an unfinished or cancelled candidate out of the revision and statistics", () => {
        expect(OUTPUT).toContain("If the candidate is unfinished or cancelled before adoption, state the unadopted work and keep the original revision.");
        expect(OUTPUT).toContain("After adoption, compare the permitted fields");
        expect(OUTPUT).toContain("Retain only the adopted clarification's actual Spec Review iterations");
        expect(OUTPUT).toContain("No usable result, no adopted candidate, or no formal publication means no statistic");
        expect(OUTPUT).toContain("best-effort: report a failure and continue without invalidating the published Plan");
    });
    test("a missing writing Section uses the same unavailable exit as a missing Skill", () => {
        expect(OUTPUT).toContain("A missing Section\nhas the same unavailable exit as a missing Skill");
        expect(OUTPUT).toContain("Revise and Restart return to the corresponding\nloaded Plan step");
        expect(OUTPUT).toContain("declined, unavailable or omitted review must preserve the existing evidence");
        expect(OUTPUT).toContain("not write null or claim that old evidence came from this attempt");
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
