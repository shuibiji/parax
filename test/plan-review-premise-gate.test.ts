/**
 * @fileoverview 验证需求评审在不同宿主上的流程、分段和关键交接
 */

import {claudeProductRoot} from "./helpers/autoplan-dual-voice.ts";
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {codexSkillPath} from "./helpers/generated-host-products.ts";

const dir = join(import.meta.dir, "../skills/plan-review");
const main = readFileSync(join(dir, "SKILL.md.tmpl"), "utf8");
const section = readFileSync(join(dir, "sections/review-sections.md.tmpl"), "utf8");

/**
 * 检查各步骤在正文中的先后顺序
 * @param source 待检查的正文
 * @param markers 标记步骤的文本
 */
function expectOrder(source: string, ...markers: string[]): void {
    let previous = -1;
    for (const marker of markers) {
        const current = source.indexOf(marker, previous + 1);
        expect(current, `${marker} missing or out of order`).toBeGreaterThan(previous);
        previous = current;
    }
}

describe("standalone Plan Review", () => {
    test("settles approach and scope before loading the technical checks", () => {
        expectOrder(main, "{{PREAMBLE}}", "{{BASE_BRANCH_DETECT}}", "# Plan Review", "{{PRIOR_DECISIONS}}",
            "{{CAPTURE_DECISIONS}}", "## Phase 1", "{{PLAN_SELECTION_POLICY:plan-review}}", "prepare-revision",
            "read-revision", "{{TODOS_POLICY:read}}", "latest", "### Landscape Check", "three separate searches", "{{PRIOR_LEARNINGS}}",
            "{{SECTION_INDEX:plan-review}}", "## Phase 2", "{{PLAN_REVIEW_REQUIREMENT_CLARIFICATION}}",
            "### Implementation Alternatives", "{{COUNTER_EVIDENCE}}", "{{CONFIDENCE_CALIBRATION}}",
            "Reuse the same concrete approach explicitly chosen by the user in this run", "STOP before Phase 3 until the user chooses", "## Phase 3", "In both expansion modes", "human and AI-assisted effort", "`ACCEPTED`", "{{PLAN_DIRECTION}}",
            "### Implementation decisions", "{{SECTION:review-sections}}", "## Section self-check", "{{EXIT_PLAN_MODE_GATE}}");
        expect(main).not.toContain("  - Edit");
        expect(main).not.toContain("### 1. Architecture");
        expect(section).toContain("CRITICAL GAP | WARNING | OK");
        expect(main).toContain("Only nested clarification may use `replace-base` for an accepted whole-section deletion");
        expect(section.match(/^### \d+\. /gm)).toHaveLength(11);
        expectOrder(section, "{{ANTI_SHORTCUT}}", "### 1. Architecture", "### 11. Design & UX",
            "mode is not `SCOPE_REDUCTION`", "{{DESIGN_SYSTEM_POLICY:consumer}}", "`proposedDesign`", "`approvedDesignDirection`",
            "{{TASKS_SECTION_EMIT:plan-review}}", "{{OUTSIDE_VOICE}}", "## Phase 6");
    });

    test("uses the real host section and one permitted outside result", () => {
        const claude = readFileSync(join(claudeProductRoot(), "skills/plan-review/SKILL.md"), "utf8");
        const body = readFileSync(join(claudeProductRoot(), "skills/plan-review/sections/review-sections.md"), "utf8");
        const codex = readFileSync(codexSkillPath("plan-review"), "utf8");
        const manifest = JSON.parse(readFileSync(join(dir, "sections/manifest.json"), "utf8"));
        expect(manifest.skill).toBe("plan-review");
        expect(manifest.sections).toHaveLength(1);
        expect(manifest.sections[0]).toMatchObject({id: "review-sections", file: "review-sections.md"});
        expectOrder(claude, "### Implementation decisions", "sections/review-sections.md", "## Section self-check");
        expect(claude).not.toContain("### 1. Architecture");
        expectOrder(body, "### 11. Design & UX", "## Phase 5: Outside Voice", '--host claude run review --agent "$REVIEW_AGENT"',
            "Do not dispatch Claude after a usable external result", "fresh Claude subagent", "## Phase 6");
        expectOrder(codex, "## Phase 3", "## Phase 4", "### 11. Design & UX", "## Phase 5: Outside Voice",
            '--host codex run review --agent "$REVIEW_AGENT"', "Do not dispatch Codex after a usable external result", "fresh Codex subagent", "## Phase 6",
            "### Next review choice", "## Section self-check");
        expect(codex).toContain("On every host carry the single real result or null from Phase 5.");
        expect(codex).not.toContain("Use Write");
        expect(codex.replaceAll("`Claude Code effort: ~45min`", "")).not.toContain("Claude Code");
        expectOrder(codex, "### 11. Design & UX", "`$parax-plan-design-review`", "### Next review choice", "`$parax-plan-design-review`");
        for (const generated of [claude, body, codex]) {
            expect(generated).not.toMatch(/\{\{[A-Z_]+(?::[^}]*)?\}\}/);
        }
    });

    test("hands off published evidence only after report, choice and learning", () => {
        expectOrder(section, "### TODO proposals", "### Completion Summary", "### Final staging check",
            'publish-revision "$PLAN_FILE" "$PLAN_TEMP"', 'read-published "$PLAN_FILE"', "{{PHASE_TASKS_PUBLISH:plan-review}}",
            "{{TODOS_POLICY:add}}", "{{PARAX_REVIEW_LOG}}", "direction summary", "{{REVIEW_DASHBOARD}}",
            "{{PLAN_FILE_REVIEW_REPORT}}", "### Next review choice", "`REPORT_PLAN_SNAPSHOT`", "`PHASE_TASKS_PUBLISHED`",
            "{{CAPTURE_LEARNINGS}}", "### Mode depth reference");
        expect(section).not.toContain("{{CAPTURE_DECISIONS}}");
    });
});
