/**
 * @fileoverview 验证三家宿主生成完整的 Skill 和独立复核步骤
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {templateDirectories} from "../scripts/gen-llms-txt.ts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {ALL_HOST_NAMES, getHostConfig} from "../hosts";

// 评审主模板
const ROOT = join(import.meta.dir, "..");
const REVIEW_TMPL = readFileSync(join(ROOT, "skills/review/SKILL.md.tmpl"), "utf8");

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

describe("complete host generation", () => {
    test("registers the three hosts and all 29 Skills", () => {
        expect(ALL_HOST_NAMES).toEqual(["claude", "codex", "agy"]);
        const names = templateDirectories(ROOT);
        expect(names).toHaveLength(29);
        expect(names).toContain("codex");
    });

    test("renders the checklist round with the native tools of each host", () => {
        const quality = readFileSync(join(ROOT, "skills/review/sections/quality-checks.md.tmpl"), "utf8");
        for (const [host, tool] of [["claude", 'subagent_type: "general-purpose"'], ["codex", "spawn_agent"], ["agy", "invoke_subagent"]] as const) {
            const source = host === "claude" ? REVIEW_TMPL.replace("{{SECTION:quality-checks}}", () => quality) : REVIEW_TMPL;
            const output = renderTemplate(source, "review", getHostConfig(host));
            const checklist = output.match(/^### 2\.4 Quality checklists$[\s\S]*?(?=^### 2\.5 Fix-First Review$)/m)?.[0];
            expect(checklist, host).toContain("### Selection (rules, no script)");
            expect(checklist, host).toContain(tool);
        }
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

    test("preserves non-checklist review sections", () => {
        const output = codex();
        expect(output).toContain("Scope Drift Detection");
        expect(output).toContain("Completion Audit");
    });
});

describe("Claude products exclude external host paths", () => {
    test("publishes one Claude entry per template", () => {
        const skills = [...new Bun.Glob("skills/*/SKILL.md").scanSync({cwd: ROOT})]
            .map(file => file.split("/")[1]!).sort();
        expect(skills).toEqual(templateDirectories(ROOT));
    });

    test("keeps Codex and AGY paths out of Claude entries and generated sections", () => {
        const paths = [
            ".agents/skills",
            "PARAX_ROOT:-$HOME/.parax/runtimes/codex",
            "PARAX_SKILLS_ROOT:-$HOME/.codex",
            ".gemini/config/plugins/parax/skills",
            "PARAX_ROOT:-$HOME/.parax/runtimes/agy",
        ];
        for (const template of new Bun.Glob("skills/**/*.md.tmpl").scanSync({cwd: ROOT})) {
            const file = template.slice(0, -".tmpl".length);
            const body = readFileSync(join(ROOT, file), "utf8");
            for (const path of paths) {
                expect(body, file).not.toContain(path);
            }
        }
    });
});
