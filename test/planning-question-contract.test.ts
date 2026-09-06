/**
 * @fileoverview 验证规划提问职责和技术简化顺序
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

import {genCounterEvidence} from "../scripts/resolvers/gen-counter-evidence.ts";
import {genPlanIndependentReview} from "../scripts/resolvers/gen-plan-independent-review.ts";
import {genPlanQuestionFormat} from "../scripts/resolvers/gen-plan-question-format.ts";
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

// 技术简化检查的固定顺序
const LADDER = [
    "Need — is this technical component necessary?",
    "Repository — can existing code, helpers, types, or patterns solve it?",
    "Standard library — can the language or runtime solve it?",
    "Native platform — can the browser, operating system, database, or framework solve it?",
    "Installed dependency — can a dependency already in the project solve it?",
    "Minimum code — can the remaining work be expressed directly in a few lines?",
] as const;

describe("plan question ownership", () => {
    test("checks only material engineering facts after investigation", () => {
        const questions = compact(genPlanQuestionFormat());
        for (const fact of [
            "The behavior that must change",
            "The behavior that must remain unchanged",
            "The included boundary and explicit non-goals",
            "The evidence that will prove completion",
        ]) {
            expect(questions).toContain(fact);
        }
        expect(questions).toContain("If the evidence is sufficient to compare approaches without guessing, ask nothing");
        expect(questions).toContain("Ask one unresolved decision at a time through AskUserQuestion");
        expect(questions).toContain("A non-blocking unknown belongs in `openQuestions`");
    });

    test("publication follows the final approval question", () => {
        const text = compact(PLAN_WRITING);
        expect(text).toContain("Only after Accept");
        expect(text).toContain("Accept, Revise, or Restart");
        expect(text).toContain("return to Phase 2: Requirement Clarification");
        expect(text).toContain("Do not publish or enter Phase 6");
        expect(text).toContain("parax-plan.ts publish");
        expect(text.match(/<parax-qid:plan-publication-approve>/g)).toHaveLength(1);
        expect(text.indexOf("<parax-qid:plan-publication-approve>"))
            .toBeLessThan(text.indexOf("parax-plan.ts publish"));
    });

    test("material independent-review challenges return the premise decision to the user", () => {
        const review = compact(genPlanIndependentReview(buildContext("plan")));
        expect(review).toContain("Ask whether the user wants one independent review");
        expect(review).toContain("When it could change a confirmed premise");
        expect(review).toContain("answers directly from the supplied context");
        expect(review).toContain(
            "without opening repository files, using tools or skills, or delegating the review",
        );
        expect(review).toContain("names the missing evidence instead of investigating it");
        expect(review).toContain("let the user keep the premise, revise it, or investigate further");
        expect(review).toContain("never treat the reviewer's opinion as the user's decision");
    });
});

describe("review boundary ownership", () => {
    test("plan-review evaluates Plan direction and technical evidence", () => {
        const review = compact(PLAN_REVIEW);
        expect(review).toContain("Map every sub-problem to existing production code");
        expect(review).toContain(
            "Compare at least two genuinely different, implementable approaches when two exist",
        );
        expect(review).toContain("### 1. Architecture");
        expect(review).toContain("### 3. Security");
        expect(review).toContain("### 6. Tests");
        expect(review).toContain("### 7. Performance");
        expect(review).toContain("Every substantive finding receives its own AskUserQuestion");
    });

    test("plan-eng-review challenges technical components without deleting requested outcomes", () => {
        const review = compact(PLAN_ENG);
        expect(review).toContain("never re-open whether the user-requested product outcome should exist");
        expect(review).toContain("Only challenge technical components introduced to deliver that outcome");
    });
});

describe("technical simplicity ladder", () => {
    test("runs the six checks in order and stops at the first sufficient solution", () => {
        expect(orderProblems(PLAN_ENG, LADDER)).toEqual([]);
        const review = compact(PLAN_ENG);
        expect(review).toContain("Stop at the first sufficient solution");
        expect(review).toContain("The six checks are not six user questions");
    });

    test("the order guard rejects a missing or reordered rung", () => {
        const missing = PLAN_ENG.replace(LADDER[2], "");
        expect(orderProblems(missing, LADDER)).toContain(`missing ${LADDER[2]}`);
        const reordered = PLAN_ENG.replace(LADDER[4], "TEMP")
            .replace(LADDER[1], LADDER[4])
            .replace("TEMP", LADDER[1]);
        expect(orderProblems(reordered, LADDER).some((problem) => problem.includes("out of order"))).toBe(true);
    });

    test("accepted simplifications update existing plan sections without a ladder report", () => {
        const review = compact(PLAN_ENG_REVIEW);
        expect(review).toContain("Apply every accepted simplification to the existing plan body");
        for (const heading of [
            "Recommended Approach",
            "Scope",
            "Non-goals",
            "Dependencies",
            "Implementation Tasks",
            "Failure Modes",
        ]) {
            expect(review).toContain(`\`${heading}\``);
        }
        expect(review).toContain("Do not add a Simplicity Ladder section");
    });
});

describe("support and counter-evidence questions", () => {
    for (const skillName of ["plan-review", "plan-eng-review"]) {
        test(`${skillName} presents one unresolved conflict instead of one question per side`, () => {
            const output = compact(genCounterEvidence(buildContext(skillName)));
            expect(output).toContain("Record support and counter-evidence separately");
            expect(output).toContain("A material unresolved conflict is one issue");
            expect(output).toContain("ask one AskUserQuestion that presents both sides");
            expect(output).toContain("Do not ask one question for support and another for counter-evidence");
        });
    }
});

describe("Autoplan search permission", () => {
    test("asks once on first need and reuses the answer across inline reviews", () => {
        const review = compact(AUTOPLAN);
        expect(AUTOPLAN).toMatch(/^  - WebSearch$/m);
        expect(review).toContain("External-search permission is never auto-decided");
        expect(review).toContain("Ask only when the first applicable inline review needs WebSearch");
        expect(review).toContain("Reuse that answer for every later inline planning review in this run");
        expect(review).toContain("Do not persist the permission beyond this Autoplan run");
        expect(review).toContain("do not ask the privacy question again");
    });
});
