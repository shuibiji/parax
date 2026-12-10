/**
 * @fileoverview 验证设计咨询的取材、预览和两种发布路径
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";

import {codexSkillPath} from "./helpers/generated-host-products.ts";

const ROOT = join(import.meta.dir, "../skills/design-consultation");

/**
 * 读取咨询入口或分段模板
 * @param file 相对模板路径
 */
function source(file: string): string {
    return readFileSync(join(ROOT, file), "utf8");
}

/**
 * 检查当前阶段按业务顺序调用的接口
 * @param text 入口或分段正文
 * @param steps 按顺序执行的步骤
 */
function ordered(text: string, steps: string[]): void {
    let previous = -1;
    for (const step of steps) {
        const index = text.indexOf(step, previous + 1);
        expect(index, step).toBeGreaterThan(previous);
        previous = index;
    }
}

describe("Design Consultation production flow", () => {
    const main = source("SKILL.md.tmpl");
    const intake = source("sections/intake-and-system.md.tmpl");
    const visual = source("sections/visual-and-publication.md.tmpl");

    test("loads immediate decisions before intake and requests advice only after research", () => {
        ordered(main, ["{{PRIOR_DECISIONS}}", "{{CAPTURE_DECISIONS}}", "{{SECTION:intake-and-system}}", "{{DESIGN_OUTSIDE_VOICES}}", "{{SECTION:visual-and-publication}}", "{{CAPTURE_LEARNINGS}}"]);
        ordered(intake, ["system check", "README", "read-published", "preference lookup", "{{PLAN_SELECTION_POLICY:choose}}", "parax-browser.ts\" status", "{{PRIOR_LEARNINGS}}", "## Confirm Context", "## Optional Research"]);
        expect(intake).toContain("taste-profile.json");
        expect(intake).toContain("canonical design directories under `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG/designs/`");
        expect(intake).toContain('approval read "<exact-design-dir>"');
        ordered(intake, ["reference only", "Bind `PLAN_FILE` and `PLAN_SNAPSHOT`", "leave `PLAN_FILE` unset", "explicitly named for publication", "{{PLAN_SELECTION_POLICY:choose}}"]);
        expect(intake).toContain("screen");
        expect(intake).toContain("notes");
        expect(intake).toContain("exact PNG");
    });

    test("uses actual reference evidence before summarizing its fit for this product", () => {
        ordered(intake, ["WebSearch", 'goto "<exact-reference-url>"', 'screenshot "<exact-research-png>"', 'parax-browser.ts" snapshot', "Read the actual screenshot", "category conventions", "emerging trends"]);
        expect(intake).toContain("no current network evidence");
    });

    test("checks the same screen before comparison and keeps HTML and font previews separate from approval", () => {
        ordered(visual, ["three named fonts", "font specimens", "same screen", "design-system-$(date +%Y%m%d)", "pass:false", "inline", "{{DESIGN_RUNTIME:consultation}}", "## Confirmed Image Values", "{{DESIGN_SYSTEM_POLICY:consultation}}"]);
        expect(visual).toContain("design-consultation-preview-$(date +%s).html");
        expect(visual).toContain("tabular-nums");
        expect(visual).toContain("## Design System\nAlways read DESIGN.md before making any visual or UI decisions.");
    });

    test("inlines both Codex sections, skips independent advice and writes the AGENTS.md reminder", () => {
        const codex = readFileSync(codexSkillPath("design-consultation"), "utf8");
        ordered(codex, ["## Context and Existing System", "## Optional Research", "Codex skips independent suggestions", "## Complete Proposal", "project-root AGENTS.md", "agreed reminder to AGENTS.md"]);
        expect(codex).not.toContain("### Optional Independent Design Suggestions");
        expect(codex).not.toContain("CLAUDE.md");
        expect(source("SKILL.md")).toContain("### Optional Independent Design Suggestions");
    });

    test.each(["claude", "codex"])("renders both root and Plan publication instructions on %s", (host) => {
        const text = renderTemplate(visual, "design-consultation", getHostConfig(host), 2);
        ordered(text, ["one final document confirmation", "system write", "system check", "prepare-revision", "replace-design-proposal", "replace-design-direction", "read-revision", "publish-revision", "read-published"]);
        expect(text.match(/### Generate and Inspect/g)).toHaveLength(1);
        expect(text).not.toMatch(/taste (?:approved|rejected)/);
        expect(text).toContain("DESIGN_SYSTEM_TEXT_APPROVED=true");
    });
});
