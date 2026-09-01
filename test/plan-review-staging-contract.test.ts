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
        const current = source.indexOf(marker);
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
    test("plan-review stages all body edits before business records", () => {
        const skill = text("skills/plan-review/SKILL.md.tmpl");
        const section = text("skills/plan-review/sections/review-sections.md.tmpl");

        expect(skill).toContain('prepare-revision "$PLAN_FILE"');
        expect(skill).toContain("every Plan Read and Edit MUST target `PLAN_TEMP`");
        expect(section).toContain('read-revision "$PLAN_TEMP"');
        expect(section).toContain('replace-base \\\n  "$PLAN_TEMP" "$PLAN_BASE_INPUT"');
        expect(section).toContain("Do not\nwrite, delete, rename, or reorder second-level headings with Edit");
        expect(section).not.toContain("Edit only `PLAN_TEMP`");
        expect(section).not.toContain("reviews edit it in place");
        expectOrder(
            section,
            "### 4.1 Stage accepted Plan body changes through the typed writer",
            "### 4.2 Stage `## Implementation Tasks`",
            'publish-revision "$PLAN_FILE" "$PLAN_TEMP"',
            "### 4.4 Publish the deferred phase task artifact",
            "{{PARAX_REVIEW_LOG}}",
            "{{PLAN_FILE_REVIEW_REPORT}}",
        );
    });

    test("plan-eng-review stages generated nodes before business records", () => {
        const skill = text("skills/plan-eng-review/SKILL.md.tmpl");
        const section = text("skills/plan-eng-review/sections/review-sections.md.tmpl");
        const generated = text("skills/plan-eng-review/sections/review-sections.md");

        expect(skill).toContain('prepare-revision "$PLAN_FILE"');
        expect(skill).toContain("every Plan Read, Edit, and section writer MUST target");
        expect(section).not.toContain("eng-sections-clean-staged");
        expect(section).toContain('replace-failure-modes \\\n  "$PLAN_TEMP" "$FAILURE_MODES_INPUT"');
        expect(generated).toContain('replace-tasks \\\n  "$PLAN_TEMP" "$IMPLEMENTATION_TASKS_INPUT"');
        expectOrder(
            section,
            "### 5.1 Stage `## Failure Modes` from semantic records",
            "### 5.2 Stage `## Implementation Tasks`",
            "### 5.4 Validate and atomically publish",
            'publish-revision "$PLAN_FILE" "$PLAN_TEMP"',
            "### 5.5 Publish the deferred phase task artifact",
            "{{PARAX_REVIEW_LOG}}",
            "{{PLAN_FILE_REVIEW_REPORT}}",
        );
    });
});

describe("Autoplan Plan revision staging", () => {
    test("uses one Phase 0 baseline and one terminal Phase 4 publication", () => {
        const template = text("skills/autoplan/SKILL.md.tmpl");
        const skill = text("skills/autoplan/SKILL.md");
        const prepare = 'parax-plan.ts prepare-revision "$PLAN_FILE"';
        const publish = 'parax-plan.ts publish-revision "$PLAN_FILE" "$PLAN_TEMP"';

        expect(occurrences(template, prepare)).toBe(1);
        expect(occurrences(template, publish)).toBe(1);
        expect(template).toContain("Every Plan Read, Edit, and\n   section writer in every inline review must target `PLAN_TEMP`");
        expect(template).toContain("Skip every loaded review's standalone `prepare-revision` and `publish-revision`");
        expect(template).toContain("{{TASKS_SECTION_AGGREGATE}}");
        expect(skill).toContain("parax-phase-tasks.ts aggregate-staged");
        expect(skill).not.toContain("AUTOPLAN_TASKS_INPUT");
        expectOrder(
            skill,
            "# PARAX_AUTOPLAN_PLAN_PREPARE_BEGIN",
            "## Phase 1 — plan-review",
            "## Phase 2 — plan-design-review",
            "## Phase 3 — plan-eng-review",
            "## Phase 4 — Final Approval Gate",
            "### 4.1 Publish and aggregate Implementation Tasks",
            "parax-phase-tasks.ts publish",
            "parax-phase-tasks.ts aggregate-staged",
            "# PARAX_AUTOPLAN_PLAN_PUBLISH_BEGIN",
            "### 4.4 Persist accepted backlog deferrals",
            "### 4.5 Persist the review records",
            "> **Phase 4 complete.**",
        );
    });

    test("keeps nonterminal decisions and every inline review off the durable Plan", () => {
        const skill = text("skills/autoplan/SKILL.md.tmpl");

        expect(skill).toContain('append-decision \\\n  "$PLAN_TEMP" "$DECISION_AUDIT_INPUT"');
        expect(skill).toContain("Do not read,\ncreate, renumber, append, or position the Markdown table with Edit");
        expect(skill).toContain("Never edit or\n  publish `PLAN_FILE` on D");
        expect(skill).toContain("leave `PLAN_FILE` byte-identical");
        expect(skill).toContain("Do not publish `PLAN_FILE` or a durable phase JSONL in Phase 2");
        expect(skill).not.toContain("plan.md is the living design doc — reviews edit it directly");
    });

    test("keeps standalone Design Review transactional while Autoplan skips its publication", () => {
        const design = text("skills/plan-design-review/SKILL.md.tmpl");
        const autoplan = text("skills/autoplan/SKILL.md.tmpl");

        expect(design).toContain('prepare-revision "$PLAN_FILE"');
        expect(design).toContain('publish-revision "$PLAN_FILE" "$PLAN_TEMP"');
        expect(autoplan).toContain("plan-design-review reuses `PLAN_TEMP`");
        expect(autoplan).toContain("skip its standalone Plan preparation and publication");
    });
});

describe("phase task publication ordering", () => {
    test("lets the calling review defer JSONL until its Plan publication succeeds", () => {
        const resolver = text("scripts/resolvers/gen-tasks-section.ts");

        expect(resolver).toContain("this staging rule never writes JSONL");
        expect(resolver).toContain("parax-plan.ts replace-tasks");
        expect(resolver).toContain("Run the production publisher only after the complete Plan command");
    });
});
