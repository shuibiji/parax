/**
 * @fileoverview 验证 Claude 与 Codex 生成产物的宿主边界
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {getHostConfig} from "../hosts";

// 评审模板与规划评审分段
const ROOT = join(import.meta.dir, "..");
const REVIEW_TMPL = readFileSync(join(ROOT, "skills/review/SKILL.md.tmpl"), "utf8");
const PLAN_REVIEW_TMPL = readFileSync(
    join(ROOT, "skills/plan-review/sections/review-sections.md.tmpl"),
    "utf8",
);

/**
 * 渲染 Claude 评审产物
 * @returns Claude 评审正文
 */
const claude = (): string => [REVIEW_TMPL, ...["quality-checks", "adversarial"].map((name) =>
    readFileSync(join(ROOT, "skills/review/sections", `${name}.md.tmpl`), "utf8"))]
    .map((source) => renderTemplate(source, "review", getHostConfig("claude"))).join("\n");

/**
 * 渲染 Codex 评审产物
 * @returns Codex 评审正文
 */
const codex = (): string =>
    renderTemplate(REVIEW_TMPL, "review", getHostConfig("codex"));

/**
 * 渲染 Codex 规划评审产物
 * @returns Codex 规划评审正文
 */
const codexPlanReview = (): string =>
    renderTemplate(PLAN_REVIEW_TMPL, "plan-review", getHostConfig("codex"));

describe("Codex host resolver suppression", () => {
    test("renders the checklist round only on the Claude host", () => {
        const claudeOutput = claude();
        expect(claudeOutput).toContain("### Selection (rules, no script)");
        expect(claudeOutput).toContain('subagent_type: "general-purpose"');
        expect(codex()).not.toContain("### Selection (rules, no script)");
    });

    test("omits Claude worker parameters from the Codex checklist section", () => {
        const output = codex();
        expect(output).not.toContain("subagent_type");
        expect(output).not.toContain("run_in_background");
        expect(output).not.toContain('isolation: "worktree"');
        expect(output).not.toContain("Agent tool call");
    });

    test("removes the recursive Codex adversarial step", () => {
        // 用这一步自己的标题区分两个宿主的产物
        const heading = "## Adversarial Review (every review diff)";
        expect(claude()).toContain(heading);
        expect(codex()).not.toContain(heading);
    });

    test("omits standalone Plan Review Outside Voice on Codex", () => {
        expect(getHostConfig("codex").suppressedResolvers).not.toContain("OUTSIDE_VOICE");
        const output = codexPlanReview();
        expect(output).not.toContain("## Phase 5: Outside Voice");
        expect(output).not.toContain("parax-plan-review-voices.ts");
        expect(output).not.toContain("TaskOutput");
        expect(output).not.toContain("parax-codex.ts run review high");
    });

    test("leaves no unresolved placeholders for either host", () => {
        expect(claude()).not.toContain("{{");
        expect(codex()).not.toContain("{{");
    });

    test("keeps parallel checklists out of suppressedResolvers", () => {
        expect(getHostConfig("codex").suppressedResolvers)
            .not.toContain("REVIEW_PARALLEL_CHECKLISTS");
    });

    test("preserves non-checklist review sections", () => {
        const output = codex();
        expect(output).toContain("Scope Drift Detection");
        expect(output).toContain("Completion Audit");
    });
});

describe("Claude products exclude Codex-only content", () => {
    const claudeDocs = [...new Bun.Glob("skills/*/SKILL.md").scanSync({cwd: ROOT})]
        .map((relativePath) => ({
            skill: relativePath.split("/")[1]!,
            body: readFileSync(join(ROOT, relativePath), "utf8"),
        }));

    // Codex 专用路径和固定措辞
    const CODEX_ONLY = [
        ".agents/skills",
        "PARAX_ROOT:-$HOME/.codex",
        "PARAX_SKILLS_ROOT:-$HOME/.codex",
        "no hooks on this host",
    ];

    test("discovers generated Claude products", () => {
        expect(claudeDocs.length).toBeGreaterThan(15);
    });

    test("keeps Codex-only paths and prose out of every Claude product", () => {
        for (const {skill, body} of claudeDocs) {
            for (const phrase of CODEX_ONLY) {
                expect(body, `${skill} contains Codex-only content: ${phrase}`)
                    .not.toContain(phrase);
            }
        }
    });

    test("retains Claude hook enforcement instructions", () => {
        const withTuning = claudeDocs.filter(({body}) => body.includes("## Question Tuning"));
        expect(withTuning.length, "No Claude product contains Question Tuning")
            .toBeGreaterThan(0);
        for (const {skill, body} of withTuning) {
            expect(body, `${skill} has no hook enforcement instruction`)
                .toContain("PostToolUse hook");
        }
    });
});
