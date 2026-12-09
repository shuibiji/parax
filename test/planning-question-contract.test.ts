/**
 * @fileoverview 验证规划提问职责和技术简化顺序
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

import {genCounterEvidence} from "../scripts/resolvers/gen-counter-evidence.ts";
import {genPlanIndependentReview} from "../scripts/resolvers/gen-plan-independent-review.ts";
import type {BuildContext} from "../scripts/resolvers";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");

/**
 * 读取仓库中的文本文件
 * @param relative 仓库相对路径
 * @returns 文件正文
 */
const source = (relative: string): string => readFileSync(join(ROOT, relative), "utf8");

// 规划流程的生产模板和动态构建源码
const PLAN = source("skills/plan/SKILL.md.tmpl");
const PLAN_WRITING = source("skills/plan/sections/plan-writing.md.tmpl");
const PLAN_REVIEW = source("skills/plan-review/sections/review-sections.md.tmpl");
const PLAN_ENG = source("skills/plan-eng-review/SKILL.md.tmpl");
const PLAN_ENG_REVIEW = source("skills/plan-eng-review/sections/review-sections.md.tmpl");
const AUTOPLAN = source("skills/autoplan/SKILL.md.tmpl");

/**
 * 构建指定 Skill 的 Claude 构建上下文
 * @param skillName Skill 名称
 * @returns 构建上下文
 */
function buildContext(skillName: string): BuildContext {
    return {
        skillName,
        tier: 2,
        runtimeRootVar: "${PARAX_ROOT}",
        binDir: "${PARAX_ROOT}/bin/",
        model: "claude",
        hostName: "claude",
    };
}

/**
 * 折叠正文中的空白
 * @param text 原始正文
 * @returns 折叠后的正文
 */
function compact(text: string): string {
    return text.replace(/\s+/g, " ").trim();
}

/**
 * 检查标记是否按给定顺序出现
 * @param text 待检查正文
 * @param markers 有序标记
 * @returns 缺失或顺序错误
 */
function orderProblems(text: string, markers: readonly string[]): string[] {
    const positions = markers.map((marker) => text.indexOf(marker));
    const problems: string[] = [];
    markers.forEach((marker, index) => {
        if (positions[index] === -1) {
            problems.push(`missing ${marker}`);
        }
        if (index > 0 && positions[index]! <= positions[index - 1]!) {
            problems.push(`${marker} is out of order`);
        }
    });
    return problems;
}

// 工程范围检查的七项调查
const SCOPE_CHECKS = [
    "1. Which existing code", "2. What is the smallest complete change", "3. Does the Plan touch more than 8 files",
    "4. For each proposed architecture", "5. Which open TODOs", "6. Compare the complete option", "7. For a new distributable",
];

describe("plan question ownership", () => {
    test("publication follows the final approval question", () => {
        const text = compact(PLAN_WRITING);
        expect(text).toContain("Only after Accept");
        const question = "Complete Plan draft — Accept, Revise, or Restart?";
        expect(text.split(question)).toHaveLength(2);
        expect(text).toContain("return to Phase 2: Requirement Clarification");
        expect(text).toContain("Do not publish or enter Phase 6");
        expect(text).toContain("parax-plan.ts\" publish");
        expect(text.indexOf(question))
            .toBeLessThan(text.indexOf("parax-plan.ts\" publish"));
    });

    test("material independent-review challenges return the premise decision to the user", () => {
        const review = compact(genPlanIndependentReview(buildContext("plan")));
        expect(review).toContain("use AskUserQuestion to ask whether the user wants one independent review");
        expect(review).toContain("The reviewer may read the repository, read-only.");
        expect(review).toContain(
            "When the review challenges a confirmed premise, use AskUserQuestion to let the user revise that premise or keep it",
        );
        expect(review).toContain("never treat the reviewer's opinion as the user's decision");
        expect(review).not.toContain("without opening repository files");
        expect(review).not.toContain("investigate further");
    });
});

describe("review boundary ownership", () => {
    test("plan-review evaluates Plan direction and technical evidence", () => {
        const review = compact(source("skills/plan-review/SKILL.md.tmpl") + PLAN_REVIEW);
        expect(review).toContain("Map every sub-problem to existing production code");
        expect(review).toContain(
            "Compare at least two genuinely different, implementable approaches when two exist",
        );
        expect(review).toContain("### 1. Architecture");
        expect(review).toContain("### 3. Security");
        expect(review).toContain("### 6. Tests");
        expect(review).toContain("### 7. Performance");
        expect(review).toContain("ask one AskUserQuestion for each unsettled substantive finding");
    });

    test("plan-eng-review challenges technical components without deleting requested outcomes", () => {
        const review = compact(PLAN_ENG);
        expect(review).toContain("Review how to implement the confirmed requirement");
        expect(review).toContain("Do not add a second scope gate, reargue the decision, silently cut components or withhold tasks based on complexity");
    });
});

describe("engineering scope challenge", () => {
    test("checks the seven scope questions before asking about excess complexity", () => {
        expect(orderProblems(PLAN_ENG, [...SCOPE_CHECKS, "Only if the complexity threshold triggers, stop and call AskUserQuestion"])).toEqual([]);
        expect(PLAN_ENG).toContain("Wait before Section 1 or any proposed Plan change");
    });

    test("the order guard rejects a missing or reordered check", () => {
        const missing = PLAN_ENG.replace(SCOPE_CHECKS[2]!, "");
        expect(orderProblems(missing, SCOPE_CHECKS)).toContain(`missing ${SCOPE_CHECKS[2]}`);
        const reordered = [...SCOPE_CHECKS].reverse();
        expect(orderProblems(PLAN_ENG, reordered).some((problem) => problem.includes("out of order"))).toBe(true);
    });

    test("accepted reductions update the existing fields and read back the staged Plan", () => {
        const step = PLAN_ENG.split("## Step 0: Scope Challenge")[1]!.split("## Section self-check")[0]!;
        expect(orderProblems(step, [
            "`narrowestWedge`, `nonGoals` or `recommendedApproach`",
            'update-base "$PLAN_TEMP"', 'read-revision "$PLAN_TEMP"', "mode is `SCOPE_REDUCED`",
        ])).toEqual([]);
        expect(PLAN_ENG_REVIEW).toContain('update-base "$PLAN_TEMP"');
        expect(PLAN_ENG_REVIEW).toContain('read-revision "$PLAN_TEMP"');
    });
});

describe("support and counter-evidence questions", () => {
    for (const skillName of ["plan-review", "plan-eng-review"]) {
        test(`${skillName} presents one unresolved conflict instead of one question per side`, () => {
            const output = compact(genCounterEvidence(buildContext(skillName)));
            expect(output).toContain("Record support and counter-evidence separately");
            expect(output).toContain("If only a technical fact is in doubt, note what remains unverified and continue with the remaining checks without asking.");
            expect(output).toContain("If a material conflict needs the user's decision, present both sides, the deciding condition, and your recommendation.");
            expect(output).toContain("If the calling workflow already has a question about that decision, include the evidence, condition, and recommendation in that question.");
            expect(output).toContain("For each remaining conflict that needs the user's decision, ask one AskUserQuestion.");
            expect(output).toContain("Do not ask one question for support and another for counter-evidence");
        });
    }
});

describe("Autoplan search permission", () => {
    test("asks once on first need and reuses the answer across inline reviews", () => {
        const review = compact(AUTOPLAN);
        expect(AUTOPLAN).toMatch(/^  - WebSearch$/m);
        expect(review).toContain("Ask permission at the first applicable external search and reuse that answer for this run.");
        expect(review).toContain("A decline skips the search. Never auto-authorize external actions.");
    });
});
