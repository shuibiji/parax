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
 * 读取咨询入口或分段正文
 * @param file 相对文件路径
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
    const main = source("SKILL.md");
    const intake = source("sections/intake-and-system.md");
    const visual = source("sections/visual-and-publication.md");

    test("loads immediate decisions before intake and requests advice only after research", () => {
        ordered(main, ["## Prior Decisions", "## Capture Decisions", "## Step 1", "sections/intake-and-system.md` and execute it",
            "### Optional Independent Design Suggestions", "sections/visual-and-publication.md` and execute it", "_Capture learnings_:"]);
        ordered(intake, ["system check", "README", "read-published", "preference lookup", "Use formal Plan references", "parax-browser.ts\" status", "_Prior learnings_:", "## Confirm Context", "## Optional Research"]);
        ordered(intake, ["taste show", "Only when the returned sessions are empty", "approval list", "Use the confirmed feedback"]);
        ordered(intake, ["Match each adopted row by `screen`", "keep `direction`", "and `notes`", "open the resolved PNG at the same row index", "failure to read that exact PNG"]);
        ordered(intake, ["reference only", "Bind `PLAN_FILE` and `PLAN_SNAPSHOT`", "leave `PLAN_FILE` unset", "explicitly named for publication", "Use formal Plan references"]);
    });

    test("uses actual reference evidence before summarizing its fit for this product", () => {
        ordered(intake, ["## Optional Research", "Only when the user chose research", "`WebSearch` on Claude Code", 'goto "<exact-reference-url>"', 'screenshot "<exact-research-png>"', 'parax-browser.ts" snapshot', "Read the actual screenshot at the returned `path`", "category conventions", "emerging trends"]);
        expect(intake).toContain("no current network evidence");
    });

    test("checks the same screen before comparison and keeps HTML and font previews separate from approval", () => {
        ordered(visual, ["three named fonts", "font specimens", "same screen", "design-system-$(date +%Y%m%d)", "pass:false", "reread regenerated images and inspect them again",
            "Show all three actual images inline before", "asking for the first Board feedback", "### Generate and Inspect", "### Comparison Board", "## Confirmed Image Values", "## Design System Artifact Policy"]);
        expect(visual).toContain("design-consultation-preview-$(date +%s).html");
        expect(visual).toContain("Neither path creates an image approval or Taste");
        expect(visual).toContain("tabular-nums");
        expect(visual).toContain("## Design System\nAlways read DESIGN.md before making any visual or UI decisions.");
    });

    test("inlines both Codex sections, offers independent advice and includes the AGENTS.md reminder", () => {
        const codex = readFileSync(codexSkillPath("design-consultation"), "utf8");
        ordered(codex, ["## Context and Existing System", "## Optional Research", "### Optional Independent Design Suggestions", 'parax-agent.ts" --host codex run review --agent "$REVIEW_AGENT"', "## Complete Proposal", "project-root AGENTS.md", "agreed reminder to AGENTS.md"]);
        expect(codex).toContain("`<agent>+subagent`");
        expect(codex).not.toContain("CLAUDE.md");
    });

    test.each(["claude", "codex"])("renders both root and Plan publication instructions on %s", (host) => {
        const text = renderTemplate(source("sections/visual-and-publication.md.tmpl"), "design-consultation", getHostConfig(host), 2);
        ordered(text, ["one final document confirmation", "system write", "system check", "prepare-revision", "replace-design-proposal", "replace-design-direction", "read-revision", "publish-revision", "read-published"]);
        expect(text.match(/### Generate and Inspect/g)).toHaveLength(1);
        expect(text).not.toMatch(/taste (?:approved|rejected)/);
        expect(text).toContain("DESIGN_SYSTEM_TEXT_APPROVED=true");
    });
});
