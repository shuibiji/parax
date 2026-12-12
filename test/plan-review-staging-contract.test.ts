/**
 * @fileoverview 验证规划评审只通过完整暂存修订发布 Plan
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

/**
 * 读取仓库内的 UTF-8 文本
 * @param path 仓库相对路径
 * @returns 文件正文
 */
function text(path: string): string {
    return readFileSync(join(ROOT, path), "utf8");
}

/**
 * 断言标记按给定顺序出现
 * @param source 待检查正文
 * @param markers 有序标记
 */
function expectOrder(source: string, ...markers: string[]): void {
    let previous = -1;
    for (const marker of markers) {
        const current = source.indexOf(marker, previous + 1);
        expect(current, `${marker} missing`).toBeGreaterThan(previous);
        previous = current;
    }
}

/**
 * 统计完整字面量出现次数
 * @param source 待检查正文
 * @param value 目标字面量
 * @returns 出现次数
 */
function occurrences(source: string, value: string): number {
    return source.split(value).length - 1;
}

describe("standalone Plan review staging", () => {
    test("plan-review stages the complete revision before ordered business records", () => {
        const skill = text("skills/plan-review/SKILL.md.tmpl");
        const section = text("skills/plan-review/sections/review-sections.md.tmpl");

        expect(skill).toContain('prepare-revision "$PLAN_FILE"');
        expect(occurrences(skill, "{{EXIT_PLAN_MODE_GATE}}"))
            .toBe(1);
        expect(skill).toContain("The model never edits the durable Plan");
        expect(section).toContain('parax-plan.ts update-base "$PLAN_TEMP"');
        expect(section).toContain(
            'parax-plan.ts replace-failure-modes "$PLAN_TEMP" "$FAILURE_MODES_INPUT"',
        );
        expect(section).toContain("{{TASKS_SECTION_EMIT:plan-review}}");
        expect(section).not.toContain("PLAN_BASE_INPUT");
        expect(section).not.toContain("replace-base");
        expectOrder(
            section,
            "### Stage every accepted primary change",
            "{{TASKS_SECTION_EMIT:plan-review}}",
            "{{OUTSIDE_VOICE}}",
            "## Phase 6: Finalize and Publish",
            "### Final staging check and durable publication",
            'publish-revision \"$PLAN_FILE\" \"$PLAN_TEMP\"',
            "{{PHASE_TASKS_PUBLISH:plan-review}}",
            "{{TODOS_POLICY:add}}",
            "{{PARAX_REVIEW_LOG}}",
            "{{REVIEW_DASHBOARD}}",
            "{{PLAN_FILE_REVIEW_REPORT}}",
            "### Next review choice",
            "{{CAPTURE_LEARNINGS}}",
        );
        const publication = section.slice(
            section.indexOf("### Final staging check and durable publication"),
            section.indexOf("### Publish phase tasks"),
        );
        expect(publication).not.toContain('read-revision \"$PLAN_TEMP\"');
        expectOrder(
            publication,
            "reuse it if the revision has not changed",
            'publish-revision \"$PLAN_FILE\" \"$PLAN_TEMP\"',
            'read-published \"$PLAN_FILE\"',
        );
        expectOrder(
            skill,
            "## Phase 1: System Audit",
            "{{SECTION:review-sections}}",
            "## Section self-check",
            "{{EXIT_PLAN_MODE_GATE}}",
        );
    });

    test("plan-eng-review stages generated nodes before business records", () => {
        const skill = text("skills/plan-eng-review/SKILL.md.tmpl");
        const section = text("skills/plan-eng-review/sections/review-sections.md.tmpl");
        const generated = text("skills/plan-eng-review/sections/review-sections.md");

        expect(skill).toContain('prepare-revision "$PLAN_FILE"');
        expect(skill).toContain("Only the typed writers modify the Plan");
        expect(section).not.toContain("eng-sections-clean-staged");
        expect(section).toContain('replace-eng-failure-modes "$PLAN_TEMP" "$ENG_FAILURE_MODES_INPUT"');
        expect(generated).toContain('replace-tasks \\\n  "$PLAN_TEMP" "$IMPLEMENTATION_TASKS_INPUT"');
        expectOrder(
            section,
            "replace-eng-failure-modes",
            "### Implementation Tasks",
            "### Publish the reviewed Plan",
            'publish-revision "$PLAN_FILE" "$PLAN_TEMP"',
            "{{PHASE_TASKS_PUBLISH:plan-eng-review}}",
            "{{PARAX_REVIEW_LOG}}",
            "{{PLAN_FILE_REVIEW_REPORT}}",
        );
    });
});

describe("Autoplan Plan revision staging", () => {
    test("uses one Phase 0 baseline and one terminal Phase 4 publication", () => {
        const template = text("skills/autoplan/SKILL.md.tmpl");
        const skill = text("skills/autoplan/SKILL.md");
        const prepare = 'parax-plan.ts" prepare-revision "$PLAN_FILE"';
        const publish = 'parax-plan.ts" publish-revision "$PLAN_FILE" "$PLAN_TEMP"';

        expect(occurrences(template, prepare)).toBe(1);
        expect(occurrences(template, publish)).toBe(1);
        expect(template).toContain("{{TASKS_SECTION_AGGREGATE}}");
        expect(skill).toContain("parax-phase-tasks.ts\" aggregate-staged");
        expect(skill).not.toContain("AUTOPLAN_TASKS_INPUT");
        expectOrder(
            skill,
            "# PARAX_AUTOPLAN_PLAN_PREPARE_BEGIN",
            "## Phase 1 — plan-review",
            "## Phase 2 — plan-design-review",
            "## Phase 2.5 — plan-case-review",
            "## Phase 3 — plan-eng-review",
            "## Phase 4 — Final Approval Gate",
            "### 4.1 Publish phase tasks",
            'parax-phase-tasks.ts" publish',
            "parax-phase-tasks.ts\" aggregate-staged",
            "# PARAX_AUTOPLAN_PLAN_PUBLISH_BEGIN",
            "### 4.3 Save approved TODOs",
            "### 4.4 Record real phase results",
            "**Phase 4 complete.**",
        );
    });

    test("keeps nonterminal decisions and every inline review off the durable Plan", () => {
        const skill = text("skills/autoplan/SKILL.md.tmpl");

        expect(skill).not.toContain("append-decision");
        expect(skill).not.toContain("DECISION_AUDIT_INPUT");
        expect(skill).toContain("Record every business decision as it forms");
        expect(skill).toContain("recheck the changed content, then return here. Do not publish.");
        expect(skill).toContain("Leave the formal Plan, phase task batches and final ledger unchanged");
        expect(skill).not.toContain("plan.md is the living design doc — reviews edit it directly");
    });

    test("uses the same staged revision for standalone Design Review publication", () => {
        const design = text("skills/plan-design-review/SKILL.md.tmpl");
        const section = text("skills/plan-design-review/sections/review-sections.md.tmpl");

        expect(design).toContain('prepare-revision "$PLAN_FILE"');
        expect(section).toContain('publish-revision \\\n  "$PLAN_FILE" "$PLAN_TEMP"');
    });
});

describe("phase task publication ordering", () => {
    test("lets the calling review defer phase publication until its Plan publication succeeds", () => {
        const resolver = text("scripts/resolvers/gen-tasks-section.ts");

        expect(resolver).toContain("This step never writes\na phase batch");
        expect(resolver).toContain('parax-plan.ts" replace-tasks');
        expect(resolver).toContain("standalone reviews publish the phase artifact\nafter the complete Plan succeeds");
    });
});
