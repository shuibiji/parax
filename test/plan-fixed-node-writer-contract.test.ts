/**
 * @fileoverview 验证固定计划节点只由结构化 TypeScript 写入器维护
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

/**
 * 读取仓库内的 UTF-8 文本
 * @param relativePath 仓库相对路径
 * @returns 文件正文
 */
function text(relativePath: string): string {
    return readFileSync(join(ROOT, relativePath), "utf8");
}

/**
 * 断言标记按顺序出现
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

describe("TypeScript-owned Plan nodes", () => {
    test("task emitters stage closed semantic JSON instead of Markdown", () => {
        const resolver = text("scripts/resolvers/gen-tasks-section.ts");

        expect(resolver).toContain('"tasks": [');
        expect(resolver).toContain('"placeholder": null');
        expect(resolver).toContain("parax-plan.ts replace-tasks");
        expect(resolver).toContain("TypeScript writer assigns");
        expect(resolver).not.toContain("**Markdown section** (write into plan body)");
        expect(resolver).not.toContain('map("- [ ] **T');
    });

    test("engineering review uses typed failure and task writers", () => {
        const template = text("skills/plan-eng-review/sections/review-sections.md.tmpl");
        expectOrder(
            template,
            "replace-failure-modes",
            "{{TASKS_SECTION_EMIT:plan-eng-review}}",
            'publish-revision "$PLAN_FILE" "$PLAN_TEMP"',
        );
        expect(template).not.toContain("eng-sections-clean-staged");
        expect(template).toContain("FAILURE_MODES_INPUT");
        expect(template).not.toContain("Delete these sections from `PLAN_TEMP`");
        expect(template).not.toContain("```markdown\n## Failure Modes");

        const generated = text("skills/plan-eng-review/sections/review-sections.md");
        expectOrder(
            generated,
            "replace-failure-modes",
            "replace-tasks",
            'publish-revision "$PLAN_FILE" "$PLAN_TEMP"',
        );
        expect(generated).not.toContain("eng-sections-clean-staged");
        expect(generated).toContain("FAILURE_MODES_INPUT");
        expect(generated).toContain("IMPLEMENTATION_TASKS_INPUT");
        expect(generated).not.toContain("Delete these sections from `PLAN_TEMP`");
        expect(generated).not.toContain("```markdown\n## Failure Modes");
    });

    test("Autoplan appends semantic decisions and aggregates semantic tasks", () => {
        const template = text("skills/autoplan/SKILL.md.tmpl");
        expect(template).toContain("DECISION_AUDIT_INPUT");
        expect(template).toContain("append-decision");
        expect(template).toContain("{{TASKS_SECTION_AGGREGATE}}");
        expect(template).not.toContain('decision-audit-read "$PLAN_TEMP"');
        expect(template).not.toContain("append a row to the `## Decision Audit Trail` section in `PLAN_TEMP`\nvia Edit");

        const generated = text("skills/autoplan/SKILL.md");
        expect(generated).toContain("DECISION_AUDIT_INPUT");
        expect(generated).toContain("append-decision");
        expect(generated).not.toContain("AUTOPLAN_TASKS_INPUT");
        expect(generated).toContain("parax-phase-tasks.ts aggregate-staged");
        expect(generated).toContain("parax-plan.ts replace-tasks");
        expect(generated).not.toContain('decision-audit-read "$PLAN_TEMP"');
        expect(generated).not.toContain("append a row to the `## Decision Audit Trail` section in `PLAN_TEMP`\nvia Edit");
        expect(generated).not.toContain('map("- [ ] **T');
    });

    test("Design Review stages tasks before consuming its complete revision", () => {
        const template = text("skills/plan-design-review/SKILL.md.tmpl");
        expectOrder(
            template,
            "replace-mockups",
            "{{TASKS_SECTION_EMIT:plan-design-review}}",
            'publish-revision "$PLAN_FILE" "$PLAN_TEMP"',
            "## Step 7 — Publish implementation tasks",
        );
        expect(template.split("{{TASKS_SECTION_EMIT:plan-design-review}}")).toHaveLength(2);
        expect(template).not.toContain("{{TASKS_SECTION_EMIT:design-review}}");

        const generated = text("skills/plan-design-review/SKILL.md");
        expectOrder(
            generated,
            "replace-mockups",
            "replace-tasks",
            'publish-revision "$PLAN_FILE" "$PLAN_TEMP"',
            "## Step 7 — Publish implementation tasks",
            "parax-phase-tasks.ts publish 'plan-design-review'",
        );
        expect(generated).not.toContain("{{TASKS_SECTION_EMIT:design-review}}");
    });
});
