/**
 * @fileoverview 验证规划提问职责和技术简化顺序
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

import {genCounterEvidence} from "../scripts/resolvers/gen-counter-evidence.ts";
import {genPlanIndependentReview} from "../scripts/resolvers/gen-plan-independent-review.ts";
import type {BuildContext} from "../scripts/resolvers";
import {expectOrder} from "./helpers/test-contract-patterns.ts";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");

/**
 * 读取仓库中的文本文件
 * @param relative 仓库相对路径
 * @returns 文件正文
 */
const source = (relative: string): string => readFileSync(join(ROOT, relative), "utf8");

// 规划流程交付给宿主的正文
const PLAN_WRITING = source("skills/plan/sections/plan-writing.md");
const PLAN_REVIEW = source("skills/plan-review/sections/review-sections.md");
const PLAN_ENG = source("skills/plan-eng-review/SKILL.md");
const PLAN_ENG_REVIEW = source("skills/plan-eng-review/sections/review-sections.md");
const AUTOPLAN = source("skills/autoplan/SKILL.md");

const HOSTS = [
    ["claude", "AskUserQuestion"],
    ["codex", "request_user_input or the preamble fallback"],
    ["agy", "ask_question"],
] as const;

/**
 * 构建规划入口的宿主上下文
 * @param skillName Skill 名称
 * @param hostName 宿主名称
 * @returns 构建上下文
 */
function buildContext(skillName: string, hostName: string): BuildContext {
    return {
        skillName,
        tier: 2,
        runtimeRootVar: "${PARAX_ROOT}",
        binDir: "${PARAX_ROOT}/bin/",
        hostName,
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

    test.each(HOSTS)("%s returns a challenged premise to the user", (host, ask) => {
        const review = compact(genPlanIndependentReview(buildContext("plan", host)));
        expect(review).toContain(`use ${ask} to ask whether the user wants one independent review`);
        expect(review).toContain("The reviewer may read the repository, read-only.");
        expect(review).toContain(
            `When the review challenges a confirmed premise, use ${ask} to let the user revise that premise or keep it`,
        );
    });
});

describe("review boundary ownership", () => {
    test("plan-review evaluates Plan direction and technical evidence", () => {
        const review = compact(source("skills/plan-review/SKILL.md") + PLAN_REVIEW);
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
        expectOrder(PLAN_ENG, ...SCOPE_CHECKS, "Only if the complexity threshold triggers, stop and call AskUserQuestion");
        expect(PLAN_ENG).toContain("Wait before Section 1 or any proposed Plan change");
    });

    test("accepted reductions update the existing fields and read back the staged Plan", () => {
        const step = PLAN_ENG.split("## Step 0: Scope Challenge")[1]!.split("## Section self-check")[0]!;
        expectOrder(step,
            "`narrowestWedge`, `nonGoals` or `recommendedApproach`",
            'update-base "$PLAN_TEMP"', 'read-revision "$PLAN_TEMP"', "mode is `SCOPE_REDUCED`",
        );
        const changes = PLAN_ENG_REVIEW.split("### Questions and accepted changes")[1]!.split("\n### ")[0]!;
        expectOrder(changes, 'update-base "$PLAN_TEMP"', 'read-revision "$PLAN_TEMP"');
    });
});

describe("support and counter-evidence questions", () => {
    for (const skillName of ["plan-review", "plan-eng-review"]) {
        test.each(HOSTS)(`%s presents one ${skillName} question per unresolved conflict`, (host) => {
            const output = compact(genCounterEvidence(buildContext(skillName, host)));
            expect(output).toContain("If a material conflict needs the user's decision, present both sides, the deciding condition, and your recommendation.");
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
