/**
 * @fileoverview 验证三家宿主生成完整的 Skill 和独立复核步骤
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {templateDirectories} from "../scripts/gen-llms-txt.ts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {ALL_HOST_NAMES, getHostConfig} from "../hosts";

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

describe("complete host generation", () => {
    test("all three hosts render all 29 Skills without filters", () => {
        expect(ALL_HOST_NAMES).toEqual(["claude", "codex", "agy"]);
        const names = templateDirectories(ROOT);
        expect(names).toHaveLength(29);
        expect(names).toContain("codex");
        for (const host of ALL_HOST_NAMES) {
            const config = getHostConfig(host);
            expect(config).not.toHaveProperty("suppressedResolvers");
            expect(config.generation).not.toHaveProperty("skipSkills");
            expect(config.generation).not.toHaveProperty("includeSkills");
            for (const name of names) {
                const template = readFileSync(join(ROOT, "skills", name, "SKILL.md.tmpl"), "utf8");
                expect(renderTemplate(template, name, config)).not.toContain("{{");
            }
        }
    });

    test("renders the checklist round with the native tools of each host", () => {
        const claudeOutput = claude();
        expect(claudeOutput).toContain("### Selection (rules, no script)");
        expect(claudeOutput).toContain('subagent_type: "general-purpose"');
        const codexOutput = codex();
        expect(codexOutput).toContain("### Selection (rules, no script)");
        expect(codexOutput).toContain("spawn_agent");
        expect(renderTemplate(REVIEW_TMPL, "review", getHostConfig("agy"))).toContain("invoke_subagent");
    });

    test("omits Claude worker parameters from the Codex checklist section", () => {
        const output = codex();
        expect(output).not.toContain("subagent_type");
        expect(output).not.toContain("run_in_background");
        expect(output).not.toContain('isolation: "worktree"');
        expect(output).not.toContain("Agent tool call");
    });

    test("keeps the challenge and skips only structured Codex self-review", () => {
        const heading = "## Adversarial Review (every review diff)";
        for (const output of [claude(), renderTemplate(REVIEW_TMPL, "review", getHostConfig("agy"))]) {
            expect(output).toContain(heading);
            expect(output).toContain("codex review --base");
        }
        const output = codex();
        expect(output).toContain(heading);
        expect(output).toContain('--host codex run challenge --agent "$REVIEW_AGENT"');
        expect(output).toContain("### Pass 3: gate: skipped");
        expect(output).not.toContain("codex review --base");
    });

    test("uses one external opinion for standalone Plan Review on Codex", () => {
        const output = codexPlanReview();
        expect(output).toContain("## Phase 5: Outside Voice");
        expect(output).toContain('--host codex run review --agent "$REVIEW_AGENT"');
        expect(output).toContain("`agent: <agent>`");
        expect(output).not.toContain("parax-plan-review-voices.ts");
        expect(output).not.toContain("TaskOutput");
        expect(output).not.toContain("parax-codex.ts run review");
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

    // Codex 专用路径
    const CODEX_ONLY = [
        ".agents/skills",
        "PARAX_ROOT:-$HOME/.parax/runtimes/codex",
        "PARAX_SKILLS_ROOT:-$HOME/.codex",
    ];

    test("discovers generated Claude products", () => {
        expect(claudeDocs).toHaveLength(29);
    });

    test("keeps Codex-only paths out of every Claude product", () => {
        for (const {skill, body} of claudeDocs) {
            for (const phrase of CODEX_ONLY) {
                expect(body, `${skill} contains Codex-only content: ${phrase}`)
                    .not.toContain(phrase);
            }
        }
    });
});
