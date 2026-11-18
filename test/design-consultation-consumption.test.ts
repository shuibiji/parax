/**
 * @fileoverview 验证设计咨询的研究提案与发布顺序
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {genDesignOutsideVoices} from "../scripts/resolvers/gen-design-runtime.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 展开设计咨询主模板或分段
 * @param file 模板相对路径
 * @param host 宿主名称
 */
function render(file: string, host = "claude"): string {
    return renderTemplate(readFileSync(join(ROOT, "skills/design-consultation", file), "utf8"), "design-consultation", getHostConfig(host), 2);
}

/**
 * 核对指定边界按序出现
 * @param text 已生成的正文
 * @param steps 按顺序排列的边界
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
    test("consumes the selected Plan mockup image and recorded constraints", () => {
        const text = render("sections/intake-and-system.md.tmpl");
        ordered(text, ["consume its exact `path`, `direction`, and `notes`", "then Read that exact PNG", "use the image with those constraints"]);
    });

    test.each(["claude", "codex"])("places research and proposal before preview on %s", (host) => {
        const main = render("SKILL.md.tmpl", host);
        expect(main).not.toContain("{{");
        ordered(main, ["## Step 0", "## Step 1", "## Step 2", "## Step 3"]);
        const intake = render("sections/intake-and-system.md.tmpl", host);
        ordered(intake, ["## Context and Existing System", "## Confirm Context", "## Memorable Characteristic", "parax-design.ts taste show", "## Optional Research"]);
        const proposal = render("sections/visual-and-publication.md.tmpl", host);
        ordered(proposal, ["## Complete Proposal", "## Focused Adjustments", "## Three Preview Briefs", "### Design Setup", "parax-design.ts approval read", "parax-design.ts taste approved", "## Confirmed Image Values", "## Final Document and Publication"]);
        expect(proposal).toContain("three different previews of the same complete proposal");
        expect(proposal).toContain("3–5 specific font candidates");
        expect(proposal).toContain("2–3 complete palettes");
        expect(main).toContain("reference only");
        expect(main).toContain("Do not create a revision during intake or proposal");
    });

    test("uses actual browser evidence only for opted-in research", () => {
        const text = render("sections/intake-and-system.md.tmpl");
        ordered(text, ["WebSearch for 5–10", "parax-browser.ts status", 'parax-browser.ts goto "<exact-reference-url>"', 'parax-browser.ts screenshot "<exact-research-png>"', "parax-browser.ts snapshot", "Read the actual screenshot"]);
        expect(text).toContain("browser/design-research-<site-name>.png");
        expect(text).toContain("3–5 relevant sites");
        expect(text).toContain("no current network evidence");
        expect(text).toContain("skip all search and browser calls");
        expect(text).toContain("Research gaps do not block the proposal");
    });

    test("specializes independent advice and Plan binding by entry and host", () => {
        const context = {skillName: "design-consultation", tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin/", explainLevel: "default" as const, hostName: "claude"};
        const advice = genDesignOutsideVoices(context);
        expect(advice).toContain('model_reasoning_effort="medium"');
        expect(advice).toContain("CSS variables");
        expect(advice).toContain("300000ms");
        expect(advice).toContain('parax-review-log.ts" write-design-outside-voices || exit $?');
        expect(advice).toContain('parax-review-log.ts" write-design-outside-voices "$PLAN_FILE"');
        expect(advice).toContain('parax-review-log.ts" read');
        expect(advice).not.toContain("LITMUS SCORECARD");
        expect(genDesignOutsideVoices({...context, hostName: "codex"})).toBe("");
        expect(genDesignOutsideVoices({...context, skillName: "plan-design-review"})).toContain('model_reasoning_effort="high"');
    });

    test.each(["claude", "codex"])("keeps rendered document bytes and durable design decisions on %s", (host) => {
        const text = render("sections/visual-and-publication.md.tmpl", host).replace(/\s+/g, " ");
        expect(text).toContain("Present the returned `content` in full and verbatim");
        expect(text).toContain("Keep confirmation and publication progress in the conversation, outside the document");
        expect(text).toContain("Record only confirmed design choices and their rationale in `decision`");
    });

    test("confirms the full document before creating the Plan revision", () => {
        const text = render("sections/visual-and-publication.md.tmpl");
        ordered(text, ["one final document confirmation", "parax-plan.ts prepare-revision", "parax-plan.ts read-revision", 'replace-design-proposal "$PLAN_TEMP" "$DESIGN_PROPOSAL_INPUT"', "parax-plan.ts read-revision", 'replace-design-direction "$PLAN_TEMP" "$DESIGN_DIRECTION_INPUT"', "parax-plan.ts read-revision", "parax-plan.ts publish-revision", "parax-plan.ts read-published"]);
        expect(text).toContain("compare its canonical target and complete content with the preview");
        expect(text).toContain("DESIGN_APPROVAL_RUN_DIR");
        expect(text).toContain("DESIGN_SYSTEM_TEXT_APPROVED=true");
        expect(text).toContain("exactly one approval mode");
        expect(text.replace(/\s+/g, " ")).toContain("text-only path preserves the existing image-direction node");
    });
});
