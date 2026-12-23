/**
 * @fileoverview 核对用例准备、独立复核和完整行为评审在两种宿主中的顺序
 */
import {expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import {buildExternalSkill} from "../scripts/gen-skill-docs.ts";

const root = join(import.meta.dir, "..");
const directory = join(root, "skills/plan-case-review");

/**
 * 核对各阶段依次出现
 * @param text 生成文档
 * @param stages 按执行顺序排列的阶段原文
 */
function ordered(text: string, stages: string[]): void {
    let position = -1;
    for (const stage of stages) {
        position = text.indexOf(stage, position + 1);
        expect(position, stage).toBeGreaterThan(-1);
    }
}

test("Claude prepares the actual artifact and completes outside review before loading the section", () => {
    const main = readFileSync(join(directory, "SKILL.md"), "utf8");
    ordered(main, ["## Select and prepare the Plan", "prepare-revision", "## System audit", "parax-review-log.ts\" read", "const {readPlanCase}", "skills/bdd/SKILL.md", "### Apply the authorized change", "update-base", "const {savePlanCase}", "## Independent review", "Run this Case challenge", "sections/review-sections.md", "## Section self-check"]);
    expect(main).toContain("  - WebSearch");
    expect(main).toContain("For unchanged text, stage the full saved body too.");
    expect(main).toContain("Formal Plan owner to remove the empty `openQuestions` section");
    const section = readFileSync(join(directory, "sections/review-sections.md"), "utf8");
    expect(main).toContain("remains unresolved after Keep or Defer");
    expect(section).toContain("ask whether to run `/parax:plan-eng-review`");
    expect(main).not.toContain("read-plan-case");
    expect(main).not.toContain("write-plan-case");
    expect(main).not.toContain("replace-case-report");
});

test("Codex inlines the same findings, task, report and handoff sequence after Case preparation", () => {
    const external = buildExternalSkill(getHostConfig("codex"), "plan-case-review", join(directory, "SKILL.md.tmpl"), root);
    const text = external.files.find((entry) => entry.rel.endsWith("/SKILL.md"))!.content;
    expect(text).toContain('CASE_INPUT=$(mktemp "$CASE_TMP_DIR/case-input.XXXXXXXX")');
    ordered(text, ["### Apply the authorized change", "remains unresolved after Keep or Defer", "update-base", "const {savePlanCase}", "## Independent review", "Run this Case challenge", "## Behavior review", "### Decide each finding", "### Final consistency", "replace-tasks", "publish-revision", "parax-phase-tasks.ts", "### Completion summary", "render-report", "replace-review-report", "### Handoff", "## Section self-check"]);
});
