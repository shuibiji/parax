/**
 * @fileoverview 验证 Plan Design Review 的生成结构和宿主产物合同
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync, readdirSync} from "node:fs";
import {dirname, join} from "node:path";

import {codexSkillPath} from "./helpers/generated-host-products.ts";

import {getHostConfig} from "../hosts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {generateLlmsTxt} from "../scripts/gen-llms-txt.ts";
import {genPlanDesignReview} from "../scripts/resolvers/gen-plan-design-review.ts";
import type {BuildContext} from "../scripts/resolvers";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");
// Plan Design Review 产物路径
const SKILL_DIR = join(ROOT, "skills", "plan-design-review");
const TEMPLATE = join(SKILL_DIR, "SKILL.md.tmpl");
const GENERATED = join(SKILL_DIR, "SKILL.md");
const SECTION_TEMPLATE = join(SKILL_DIR, "sections", "review-sections.md.tmpl");
const SECTION_GENERATED = join(SKILL_DIR, "sections", "review-sections.md");
const MANIFEST = join(SKILL_DIR, "sections", "manifest.json");
// Claude 产物构建上下文
const CONTEXT: BuildContext = {
    skillName: "plan-design-review",
    tier: 2,
    runtimeRootVar: "${PARAX_ROOT}",
    binDir: "${PARAX_ROOT}/bin",
    hostName: "claude",
};

/**
 * 读取并确认产物文件存在
 * @param path 产物路径
 * @returns 文件正文
 */
function requireText(path: string): string {
    expect(existsSync(path), `missing product file: ${path}`).toBe(true);
    return existsSync(path) ? readFileSync(path, "utf8") : "";
}

/**
 * 列出所有包含模板的 Skill
 * @returns 按名称排序的 Skill
 */
function skillTemplates(): string[] {
    return readdirSync(join(ROOT, "skills"), {withFileTypes: true})
        .filter((entry) => entry.isDirectory())
        .filter((entry) => existsSync(join(ROOT, "skills", entry.name, "SKILL.md.tmpl")))
        .map((entry) => entry.name)
        .sort((a, b) => a.localeCompare(b));
}

describe("plan-design-review build contract", () => {
    test("the skill ships a template, generated product, section pair, and passive manifest", () => {
        for (const path of [
            TEMPLATE,
            GENERATED,
            SECTION_TEMPLATE,
            SECTION_GENERATED,
            MANIFEST,
        ]) {
            expect(existsSync(path), `missing product file: ${path}`).toBe(true);
        }

        const manifest = existsSync(MANIFEST)
            ? JSON.parse(readFileSync(MANIFEST, "utf8")) as Record<string, unknown>
            : {};
        expect(manifest["skill"]).toBe("plan-design-review");
        expect(manifest).not.toHaveProperty("applies_when");
        expect(manifest).not.toHaveProperty("required_for");
        expect(manifest["sections"]).toEqual([
            {
                id: "review-sections",
                file: "review-sections.md",
                title: "7 technical design review passes and required outputs",
                trigger: "running the 7 technical design review passes and publishing their outputs",
            },
        ]);
    });

    test("the template uses the shared section and host-aware design runtime resolvers", () => {
        const template = requireText(TEMPLATE);
        expect(template).toContain("{{SECTION_INDEX:plan-design-review}}");
        expect(template).toContain("{{SECTION:review-sections}}");
        expect(template).toContain("{{PLAN_DESIGN_REVIEW:runtime}}");
        expect(template).toContain("{{PLAN_DESIGN_REVIEW:mode}}");
    });

    test("Claude renders a section pointer while Codex receives the section inline", () => {
        const template = requireText(TEMPLATE);
        if (!template) {
            return;
        }
        const claude = renderTemplate(template, "plan-design-review", getHostConfig("claude"));
        const codex = renderTemplate(template, "plan-design-review", getHostConfig("codex"));

        expect(claude).toContain("/skills/plan-design-review/sections/review-sections.md");
        expect(claude).toContain("**STOP.** Before running the 7 technical design review passes");
        expect(claude).not.toContain("### Pass 7 — Unresolved Design Decisions");

        expect(codex).toContain("### Pass 7 — Unresolved Design Decisions");
        expect(codex).not.toContain("/skills/plan-design-review/sections/review-sections.md");
        expect(codex).toContain("Use the current Codex host's built-in `$imagegen` skill");
        expect(codex).not.toContain("parax-codex.ts imagegen");

        expect(claude).not.toContain("{{");
        expect(codex).not.toContain("{{");
    });

    test("the design resolver selects the host runtime and rejects unknown fragments", () => {
        const claude = genPlanDesignReview(CONTEXT, "runtime");
        const codex = genPlanDesignReview({...CONTEXT, hostName: "codex"}, "runtime");
        const mode = genPlanDesignReview(CONTEXT, "mode");

        expect(claude).toContain("parax-codex.ts imagegen");
        for (const command of [
            "parax-design.ts run create",
            "parax-design.ts image import",
            "parax-design.ts board render",
            "parax-design.ts board publish",
            "parax-design.ts run approve",
        ]) {
            expect(claude).toContain(command);
            expect(codex).toContain(command);
        }
        expect(codex).toContain("current Codex host's built-in `$imagegen` skill");
        expect(codex).not.toContain("parax-codex.ts imagegen");
        expect(mode).toContain("Autoplan Phase 2");
        expect(mode).toContain("never a design review record");
        expect(() => genPlanDesignReview(CONTEXT, "unknown")).toThrow(
            "PLAN_DESIGN_REVIEW requires runtime or mode",
        );
    });

    test("generated Claude and Codex products carry host-correct image generation instructions", () => {
        const claude = requireText(GENERATED);
        const codexPath = codexSkillPath("plan-design-review");
        const codex = requireText(codexPath);
        const metadataPath = join(dirname(codexPath), "agents", "openai.yaml");

        expect(claude).toContain("parax-codex.ts imagegen");
        expect(claude).not.toContain("Use the current Codex host's built-in `$imagegen` skill");
        expect(codex).toContain("Use the current Codex host's built-in `$imagegen` skill");
        expect(codex).not.toContain("parax-codex.ts imagegen");
        expect(existsSync(metadataPath), `missing Codex metadata: ${metadataPath}`).toBe(true);
    });

    test("llms.txt discovers all 28 skills including plan-design-review", () => {
        const generated = generateLlmsTxt({root: ROOT, strict: true});
        expect(skillTemplates()).toHaveLength(28);
        expect(generated.skills).toHaveLength(28);
        expect(generated.skills.map((skill) => skill.name)).toContain("plan-design-review");
        expect(generated.content).toContain(
            "[/plan-design-review](skills/plan-design-review/SKILL.md)",
        );
        expect(readFileSync(join(ROOT, "llms.txt"), "utf8")).toBe(generated.content);
    });
});
