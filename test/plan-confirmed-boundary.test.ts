/**
 * @fileoverview 验证已确认的 Plan 工作流、动态构建和正式语义合同
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

import {getHostConfig} from "../hosts";
import {
    PLAN_BASE_SECTION_FIELDS,
    extractPlanBase,
    replacePlanBase,
} from "../lib/plan-artifact.ts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {
    RESOLVERS,
    type BuildContext,
} from "../scripts/resolvers";
import {genPlanQuestionFormat} from "../scripts/resolvers/gen-plan-question-format.ts";
import {genPlanSections} from "../scripts/resolvers/gen-plan-sections.ts";

const ROOT = join(import.meta.dir, "..");
const PLAN_TEMPLATE_PATH = join(ROOT, "skills", "plan", "SKILL.md.tmpl");
const PLAN_TEMPLATE = readFileSync(PLAN_TEMPLATE_PATH, "utf8");

const FIELDS = [
    "problemStatement",
    "motivation",
    "constraints",
    "narrowestWedge",
    "nonGoals",
    "premises",
    "approachesConsidered",
    "recommendedApproach",
    "risksAndDrawbacks",
    "dependencies",
    "openQuestions",
    "successCriteria",
    "distributionPlan",
    "nextSteps",
] as const;

const HEADINGS = [
    "## Problem Statement",
    "## Motivation",
    "## Constraints",
    "## Narrowest Wedge",
    "## Non-goals",
    "## Premises",
    "## Independent Review Evidence",
    "## Approaches Considered",
    "## Recommended Approach",
    "## Risks & Drawbacks",
    "## Dependencies",
    "## Open Questions",
    "## Success Criteria",
    "## Distribution Plan",
    "## Next Steps",
] as const;

/**
 * 构建指定宿主的 Plan Resolver 上下文
 * @param hostName 宿主名称
 * @returns Plan 构建上下文
 */
function context(hostName: "claude" | "codex"): BuildContext {
    return {
        skillName: "plan",
        tier: 2,
        runtimeRootVar: "${PARAX_ROOT}",
        binDir: "${PARAX_ROOT}/bin",
        hostName,
    };
}

/**
 * 检查标记按给定顺序出现
 * @param text 待检查正文
 * @param markers 有序标记
 */
function expectOrder(text: string, markers: readonly string[]): void {
    let previous = -1;
    for (const marker of markers) {
        const current = text.indexOf(marker);
        expect(current, `missing marker: ${marker}`).toBeGreaterThan(-1);
        expect(current, `out of order: ${marker}`).toBeGreaterThan(previous);
        previous = current;
    }
}

/**
 * 构建完整的计划语义字段
 * @returns 每个字段都有正文的计划语义
 */
function sectionBodies(): Record<(typeof FIELDS)[number], string> {
    return Object.fromEntries(FIELDS.map((field) => [field, `Body for ${field}.`])) as Record<
        (typeof FIELDS)[number],
        string
    >;
}

describe("confirmed Plan workflow", () => {
    test("keeps the complete workflow in the Plan business template", () => {
        expectOrder(PLAN_TEMPLATE, [
            "## Step 0 — Pre-flight",
            "## Step 1 — Investigate the Requirement and Current Behavior",
            "## Step 2 — Resolve Material Missing Information",
            "## Step 3 — Related Plan Discovery",
            "## Step 4 — External Practice Research",
            "## Step 5 — Confirm Engineering Premises",
            "## Step 6 — Optional Independent Review",
            "## Step 7 — Compare Approaches",
            "## Step 8 — Confirm the Complete Draft",
            "## Step 9 — Publish and Read Back",
        ]);
        expect(PLAN_TEMPLATE.match(/\{\{TODOS_POLICY:read}}/g)).toHaveLength(1);
    });

    test("asks only for four material engineering gaps", () => {
        const output = genPlanQuestionFormat();
        expect(output).toContain("What behavior must change");
        expect(output).toContain("What behavior must remain unchanged");
        expect(output).toContain("What scope is included");
        expect(output).toContain("How completion will be verified");
        expect(output).toContain("Do not ask when the request or repository evidence already answers it");
    });

    test("registers one Codex-first independent review with one-result semantics", () => {
        expect(Object.hasOwn(RESOLVERS, "PLAN_INDEPENDENT_REVIEW")).toBe(true);

        const resolver = RESOLVERS["PLAN_INDEPENDENT_REVIEW"]!;
        const claude = resolver(context("claude"));
        const codex = resolver(context("codex"));
        for (const output of [claude, codex]) {
            expect(output).toContain("at most one usable independent-review result");
            expect(output).toContain("after the premises are confirmed");
            expect(output).toContain("before approaches are compared");
        }
        expect(claude.indexOf("parax-codex.ts run review high"))
            .toBeLessThan(claude.indexOf("Claude subagent"));
        expect(claude).toContain("Only when Codex returns no usable result");
        expect(codex).toContain("Call `spawn_agent`");
    });

    test("renders the same workflow and semantic contract for Claude and Codex", () => {
        const claude = renderTemplate(PLAN_TEMPLATE, "plan", getHostConfig("claude"));
        const codex = renderTemplate(PLAN_TEMPLATE, "plan", getHostConfig("codex"));
        for (const output of [claude, codex]) {
            expectOrder(output, [
                "## Step 1 — Investigate the Requirement and Current Behavior",
                "## Step 3 — Related Plan Discovery",
                "## Step 4 — External Practice Research",
                "## Step 5 — Confirm Engineering Premises",
                "## Step 6 — Optional Independent Review",
                "## Step 7 — Compare Approaches",
                "## Step 8 — Confirm the Complete Draft",
                "## Step 9 — Publish and Read Back",
            ]);
            for (const field of FIELDS) {
                expect(output).toContain(`\`${field}\``);
            }
        }
    });
});

describe("confirmed Plan semantic contract", () => {
    test("maps all fourteen section fields in the fixed order", () => {
        expect(PLAN_BASE_SECTION_FIELDS.map(([field]) => field)).toEqual([...FIELDS]);
        const output = genPlanSections();
        expectOrder(output, FIELDS.map((field) => `\`${field}\``));
        expect(output).toContain("closed semantic JSON object containing only `sections`");
        expect(output).toContain("`independentReviewEvidence`");
    });

    test("renders and strictly reads every fixed node in canonical order", () => {
        const rendered = replacePlanBase("# Plan\n", {
            supersedes: "tester-main-plan-20260830-000000.md",
            restorePoint: null,
            sections: sectionBodies(),
            independentReviewEvidence: "One usable review result.",
        });
        expectOrder(rendered, HEADINGS);
        expect(Object.keys(extractPlanBase(rendered))).toEqual([
            "supersedes",
            "restorePoint",
            "sections",
            "independentReviewEvidence",
        ]);
        expect(extractPlanBase(rendered).sections).toEqual(sectionBodies());
    });
});
