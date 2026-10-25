/**
 * @fileoverview 验证已确认的 Plan 工作流、动态分段和正式语义合同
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
import {getQuestion} from "../scripts/question-registry.ts";
import {
    RESOLVERS,
    type BuildContext,
} from "../scripts/resolvers";
import {genPlanQuestionFormat} from "../scripts/resolvers/gen-plan-question-format.ts";
import {genPlanSections} from "../scripts/resolvers/gen-plan-sections.ts";

const ROOT = join(import.meta.dir, "..");
const PLAN_TEMPLATE_PATH = join(ROOT, "skills", "plan", "SKILL.md.tmpl");
const PLAN_WRITING_PATH = join(
    ROOT,
    "skills",
    "plan",
    "sections",
    "plan-writing.md.tmpl",
);
const PLAN_MANIFEST_PATH = join(ROOT, "skills", "plan", "sections", "manifest.json");
const PLAN_TEMPLATE = readFileSync(PLAN_TEMPLATE_PATH, "utf8");
const PLAN_WRITING = readFileSync(PLAN_WRITING_PATH, "utf8");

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
        explainLevel: "default",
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
 * 构建完整的 Plan 语义字段
 * @returns 每个字段都有正文的 Plan 语义
 */
function sectionBodies(): Record<(typeof FIELDS)[number], string> {
    return Object.fromEntries(FIELDS.map((field) => [field, `Body for ${field}.`])) as Record<
        (typeof FIELDS)[number],
        string
    >;
}

describe("confirmed Plan workflow", () => {
    test("keeps the investigation phases in order in the main template", () => {
        expectOrder(PLAN_TEMPLATE, [
            "## Phase 1: Context Gathering",
            "## Phase 2.5: Related Plan Discovery",
            "## Phase 2: Requirement Clarification",
            "## Phase 2.75: External Practices",
            "## Phase 3: Premise Challenge",
            "## Phase 4: Alternatives Generation",
            "## Phase 4.5: Plan Synthesis",
            "{{SECTION:plan-writing}}",
        ]);
        expect(PLAN_TEMPLATE).toContain("{{SECTION_INDEX:plan}}");
        expect(PLAN_TEMPLATE).toContain("{{PLAN_SECTIONS}}");
        expect(PLAN_TEMPLATE.match(/\{\{TODOS_POLICY:read}}/g)).toHaveLength(1);
        expect(PLAN_TEMPLATE).toContain("This skill produces an engineering Plan, not implementation");
        expect(PLAN_TEMPLATE).toContain("Do not write code, scaffold a");
        expect(PLAN_TEMPLATE).not.toContain("parax-plan.ts publish");
    });

    test("lists existing Plans, continues past discovery errors, and checks its own sections", () => {
        const allowedTools = PLAN_TEMPLATE.match(/^allowed-tools:\n((?:[ \t]+-.*\n)*)/m)?.[1] ?? "";
        expect(allowedTools).toContain("- Write");
        expect(allowedTools).not.toMatch(/^[ \t]+- Edit$/m);
        expect(PLAN_TEMPLATE).toContain(
            'ls -t "${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$(bun ${PARAX_ROOT}/bin/parax-slug.ts)"/*-plan-*.md',
        );
        expect(PLAN_TEMPLATE).toContain(
            "If the command fails, show its actual error and\ncontinue as if no related Plan was found",
        );
        expect(PLAN_TEMPLATE).toContain(
            "If first-principles reasoning shows that the conventional approach does not hold here",
        );
        expect(PLAN_TEMPLATE).toContain("you may add one approach that frames the problem differently");
        expectOrder(PLAN_TEMPLATE, [
            "{{SECTION:plan-writing}}",
            "## Section self-check (before you finish)",
            "{{CAPTURE_LEARNINGS}}",
        ]);
    });

    test("runs Spec Review before the first draft and records the statistic after publication", () => {
        expectOrder(PLAN_WRITING, [
            "**Spec Review.**",
            "Show the complete formal Plan exactly as it will be written",
            "parax-plan.ts publish",
            "parax-spec-review.ts write plan",
            "{{CAPTURE_DECISIONS}}",
        ]);
        for (const dimension of ["Completeness", "Consistency", "Clarity", "Scope", "Feasibility"]) {
            expect(PLAN_WRITING).toContain(`**${dimension}**`);
        }
        const text = PLAN_WRITING.replace(/\s+/g, " ");
        expect(text).toContain("for at most three rounds in total");
        expect(text).toContain("move the remaining issues into the draft's `openQuestions`");
        expect(text).toContain("Spec Review unavailable — the draft below is unreviewed.");
        expect(text).toContain("A Revise does not repeat Spec Review.");
        expect(text).toContain("A session that ends without Accept writes no statistic.");
    });

    test("keeps alternatives, formal publication, and handoff in the writing section", () => {
        expectOrder(PLAN_WRITING, [
            "## Phase 5: Formal Plan",
            "## Phase 6: Handoff",
        ]);
        expect(PLAN_WRITING).not.toContain("## Phase 4: Alternatives Generation");
        expect(PLAN_WRITING).not.toContain("## Phase 4.5: Plan Synthesis");
        expect(PLAN_WRITING).not.toContain("{{PLAN_SECTIONS}}");
        expect(PLAN_WRITING).toContain("Show the complete formal Plan exactly as it will be written");
        expect(PLAN_WRITING).toContain("Complete Plan draft — Accept, Revise, or Restart?");
        expect(PLAN_WRITING).toContain("Only Accept advances to publication and Phase 6");
        expect(PLAN_WRITING).toContain(
            "return to Phase 2.5: Related Plan Discovery and continue into Phase 2: Requirement Clarification",
        );
        expect(PLAN_WRITING).toContain("parax-plan.ts publish");
        expect(getQuestion("plan-publication-approve")).toEqual({
            id: "plan-publication-approve",
            skill: "plan",
            category: "approval",
            door_type: "two-way",
            options: ["accept", "revise", "restart"],
            description: "Approve the complete Plan for publication, revise it, or restart planning?",
        });
        expectOrder(PLAN_TEMPLATE, ["{{SECTION:plan-writing}}", "{{CAPTURE_LEARNINGS}}"]);

        const manifest = JSON.parse(readFileSync(PLAN_MANIFEST_PATH, "utf8")) as {
            skill: string;
            sections: Array<{id: string; file: string; title: string; trigger: string}>;
        };
        expect(manifest.skill).toBe("plan");
        expect(manifest.sections).toEqual([{
            id: "plan-writing",
            file: "plan-writing.md",
            title: "Confirm and publish the formal Plan, then hand off",
            trigger: "confirming and publishing the formal Plan through handoff (Phases 5-6, after Plan synthesis is complete)",
        }]);
    });

    test("resolves only material engineering gaps", () => {
        const output = genPlanQuestionFormat();
        expect(output).toContain("The behavior that must change");
        expect(output).toContain("The behavior that must remain unchanged");
        expect(output).toContain("The included boundary and explicit non-goals");
        expect(output).toContain("The evidence that will prove completion");
        expect(output).toContain("If the evidence is sufficient to compare");
    });

    test("generates the Codex-first independent review only for the Claude host", () => {
        expect(Object.hasOwn(RESOLVERS, "PLAN_INDEPENDENT_REVIEW")).toBe(true);

        const resolver = RESOLVERS["PLAN_INDEPENDENT_REVIEW"]!;
        const claude = resolver(context("claude"));
        expectOrder(claude, [
            'command -v codex >/dev/null 2>&1 && echo "CODEX_AVAILABLE" || echo "CODEX_NOT_AVAILABLE"',
            "Whether or not Codex is installed, use AskUserQuestion",
            `codex exec "$(cat "$PROMPT_FILE")" -C "$REPO_ROOT" -s read-only -c 'model_reasoning_effort="high"' -c 'web_search="cached"'`,
            "dispatch one fresh Claude subagent",
            "SECOND OPINION (Codex):",
        ]);
        expect(claude).toContain("timeout: 300000");
        expect(claude).toContain("`auth`, `login`, `unauthorized`, or `API key`");
        expect(claude).toContain("SECOND OPINION (Claude subagent):");
        expect(claude).toContain("Keep at most one usable result");
        expect(claude).toContain("never treat the reviewer's opinion as the user's decision");
        expect(claude).not.toContain("codex_reviews");
        expect(resolver(context("codex"))).toBe("");
    });

    test("renders the same ordered workflow and semantic fields for both hosts", () => {
        const claudeMain = renderTemplate(PLAN_TEMPLATE, "plan", getHostConfig("claude"));
        const claudeWriting = renderTemplate(PLAN_WRITING, "plan", getHostConfig("claude"));
        const codex = renderTemplate(PLAN_TEMPLATE, "plan", getHostConfig("codex"));
        const claude = `${claudeMain}\n${claudeWriting}`;
        const workflowHeadings = [
            "## Phase 1: Context Gathering",
            "## Phase 2.5: Related Plan Discovery",
            "## Phase 2: Requirement Clarification",
            "## Phase 2.75: External Practices",
            "## Phase 3: Premise Challenge",
            "## Phase 4: Alternatives Generation",
            "## Phase 4.5: Plan Synthesis",
            "## Phase 5: Formal Plan",
            "## Phase 6: Handoff",
        ];
        for (const output of [claude, codex]) {
            expectOrder(output, workflowHeadings);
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
        expect(output).toContain("`independentReviewEvidence`");
        expect(output).not.toContain("### Publication");
    });

    test("omits every unconfirmed optional node without changing fixed order", () => {
        const sections = Object.fromEntries(FIELDS.map((field) => [field, null])) as Record<
            (typeof FIELDS)[number],
            string | null
        >;
        sections.problemStatement = "One confirmed problem.";
        sections.recommendedApproach = "One accepted approach.";

        const rendered = replacePlanBase("# Plan\n", {
            supersedes: null,
            restorePoint: null,
            sections,
            independentReviewEvidence: null,
        });

        expect(rendered).toBe([
            "# Plan",
            "",
            "## Problem Statement",
            "",
            "One confirmed problem.",
            "",
            "## Recommended Approach",
            "",
            "One accepted approach.",
            "",
        ].join("\n"));
        expect(extractPlanBase(rendered).sections).toEqual(sections);
        expect(rendered).not.toContain("## Independent Review Evidence");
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
