/**
 * @fileoverview 核对工程评审的范围决定、四段顺序和产物交接
 */
import {claudeProductRoot} from "./helpers/autoplan-dual-voice.ts";
import {expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import {buildExternalSkill} from "../scripts/gen-skill-docs.ts";

const directory = join(import.meta.dir, "../skills/plan-eng-review");
const entry = readFileSync(join(claudeProductRoot(), "skills/plan-eng-review/SKILL.md"), "utf8");
const section = readFileSync(join(claudeProductRoot(), "skills/plan-eng-review/sections/review-sections.md"), "utf8");

/**
 * 检查标记是否依次出现在正文中
 * @param text 生成后的正文
 * @param markers 按执行顺序排列的标记
 */
function expectOrder(text: string, markers: string[]): void {
    let offset = 0;
    for (const marker of markers) {
        const index = text.indexOf(marker, offset);
        expect(index, marker).toBeGreaterThanOrEqual(offset);
        offset = index + marker.length;
    }
}

test("scope choice precedes the four sections and accepted reductions are staged", () => {
    expect(entry.slice(0, entry.indexOf("\n---", 3))).not.toContain("  - Edit");
    const engineering = readFileSync(join(directory, "SKILL.md.tmpl"), "utf8");
    expect(engineering).toContain("AskUserQuestion on Claude, `ask_question` on AGY or `request_user_input` on Codex");
    expectOrder(entry, ["## Capture Decisions", "prepare-revision", 'read-revision "$PLAN_TEMP"', "## Step 0: Scope Challenge", "more than 8 files", "more than 2 new classes or services",
        "**Counter-evidence — try to falsify the libraries / patterns / architecture chosen**", "Only if the complexity threshold triggers, stop and call AskUserQuestion", 'update-base "$PLAN_TEMP"', 'read-revision "$PLAN_TEMP"', "SCOPE_REDUCED", "FULL_REVIEW", "sections/review-sections.md"]);
});

test("standalone CASE validation uses the staged snapshot and inline tasks exist before handoff", () => {
    const start = entry.indexOf("**Autoplan inline:**");
    const end = entry.indexOf("**Managed single-stage");
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const inline = entry.slice(start, end);
    expectOrder(inline, ["`readPlanCase`", "`CASE_FILE`", "`caseBody`", "checkPlanCaseBody("]);
    expect(inline.match(/checkPlanCaseBody\(/g)).toHaveLength(1);
    expect(inline).toContain("checkPlanCaseBody(caseBody, PLAN_SNAPSHOT.approvedMockups.map(m => m.path))");
    expect(inline).not.toMatch(/parax-case-validate|checkCaseVisualTargets/);
    expectOrder(entry, ["const {readPlanCase, checkPlanCaseBody}", "const found = readPlanCase(", "checkPlanCaseBody(found.body, snapshot.approvedMockups.map"]);
    expectOrder(section, ['replace-tasks', 'read-revision "$PLAN_TEMP"', `printf '%s\\n' "$PLAN_SNAPSHOT"`, 'PLAN_ENG_REVIEW_TASKS_INPUT', 'publish-revision "$PLAN_FILE" "$PLAN_TEMP"']);
});

test("managed Engineering returns decisions and publishes its own tagged phase after readback", () => {
    const managed = entry.slice(entry.indexOf("**Managed single-stage"), entry.indexOf("**Standalone:**"));
    expectOrder(managed, ["auto_policy", "events", "decision", "reason", "hard_stop"]);
    expectOrder(section, ["reviewPath", "reviewLog", "## Required Outputs", "PLAN_ENG_REVIEW_TASKS_INPUT",
        "Standalone and managed single-stage", 'publish-revision "$PLAN_FILE"', 'read-published "$PLAN_FILE"',
        "publish 'plan-eng-review'", 'read "$PHASE_TASKS_RUN_ID"', "readBack: true", 'rm -f -- "$IMPLEMENTATION_TASKS_INPUT"',
        "## Completion Summary", '"via":"autoplan"', '"type":"plan-eng-review"', "receiptPath", "## Next Steps"]);
    expect(section).not.toContain("Only standalone continues below");
});

test("the checklist follows the coverage diagram before performance and the outside opinion", () => {
    expectOrder(section, ["### 1. Architecture", "### 2. Code Quality", "### 3. Tests", "COVERAGE", "QUALITY", 'parax-test-plan.ts" write --source eng-review', "TEST_PLAN_FILE", "Prompt/LLM changes", "### 4. Performance", "## Outside Voice — Independent Challenge", "## Required Outputs"]);
});

test("Codex inlines Tests and requests one standalone outside opinion", () => {
    const output = buildExternalSkill(getHostConfig("codex"), "plan-eng-review", join(directory, "SKILL.md.tmpl"), join(directory, "../.."));
    const body = output.files.find((file) => file.rel.endsWith("/SKILL.md"))!.content;
    expectOrder(body, ["## Step 0: Scope Challenge", "more than 2 new classes or services",
        "**Counter-evidence — try to falsify the libraries / patterns / architecture chosen**", "Only if the complexity threshold triggers, stop and call AskUserQuestion", "### 1. Architecture", "### 3. Tests", 'parax-test-plan.ts" write --source eng-review', "### 4. Performance", "## Outside Voice — Independent Challenge", "## Required Outputs"]);
    expectOrder(body, ["## Outside Voice — Independent Challenge", '--host codex run review --agent "$REVIEW_AGENT"', "fresh Codex subagent", "## Required Outputs"]);
    expect(body).not.toMatch(/(?:with|use) `?Write`?\b/i);
    expect(body).not.toContain("- Outside voice:");
    expect(body).toContain("On every host account for the outside result, skip or unavailability and applicable record.");
    expect(body).not.toContain("Codex has no standalone outside section");
    expect(section).toContain("## Outside Voice — Independent Challenge");
    expect(section.slice(section.indexOf("## Completion Summary"))).toContain("Only in standalone Engineering, append the `Outside voice` result to this summary");
});

test("publishes engineering findings separately from requirements and hands off the exact artifacts", () => {
    expectOrder(section, ['replace-eng-failure-modes', "Step | Modules touched | Depends on", "replace-tasks", 'publish-revision "$PLAN_FILE" "$PLAN_TEMP"', 'read-published "$PLAN_FILE"', 'PHASE_TASKS_PUBLISHED', "## Completion Summary", "git log", '"type":"plan-eng-review"', "Eng review (<MODE>):", "render-report", "## Next Steps"]);
    expect(section).toContain('mktemp "$PLAN_TMP_DIR/eng-failure-modes.XXXXXXXX"');
    expectOrder(section, ["replace-eng-failure-modes", 'read-revision "$PLAN_TEMP"', `printf '%s\\n' "$PLAN_SNAPSHOT"`, 'rm -f -- "$ENG_FAILURE_MODES_INPUT"']);
    expect(section).not.toContain("Lake Score");
    expect(section).not.toContain("replace-failure-modes");
    expect(section).toContain('parax-test-plan.ts" read "$TEST_PLAN_FILE"');
});
