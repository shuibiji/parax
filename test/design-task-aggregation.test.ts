/**
 * @fileoverview 验证设计任务参与 TypeScript 阶段选择、排序和精确去重
 */

import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

/**
 * 读取仓库文件
 * @param relative 仓库相对路径
 * @returns 文件正文
 */
function text(relative: string): string {
    return readFileSync(join(ROOT, relative), "utf8");
}

describe("design and engineering task aggregation", () => {
    test("selection keeps the existing phase order after priority", () => {
        const source = text("bin/parax-phase-tasks.ts");
        expect(source).toContain(
            'const phaseOrder = {"plan-review": 0, "plan-design-review": 1, "plan-eng-review": 2}',
        );
        expect(source).toContain("priorityOrder[left.priority] - priorityOrder[right.priority]");
        expect(source).toContain("phaseOrder[left.phase] - phaseOrder[right.phase]");
    });

    test("deduplication uses exact component sorted files and title", () => {
        const source = text("bin/parax-phase-tasks.ts");
        expect(source).toContain(
            "JSON.stringify([task.component, [...task.files].sort(), task.title])",
        );
        expect(source).not.toContain("possible-duplicate");
    });

    test("selection is isolated by exact Plan and recent commits", () => {
        const source = text("bin/parax-phase-tasks.ts");
        expect(source).toContain("artifact.metadata.plan === plan");
        expect(source).not.toContain("artifact.metadata.branch === branch");
        expect(source).toContain("commits.has(artifact.metadata.commit)");
        expect(source).toContain('["log", "--format=%H", "-n", "5"]');
    });

    test("Design Review publishes through the same strict family writer", () => {
        const product = text("skills/plan-design-review/sections/review-sections.md");
        expect(product).toContain("parax-phase-tasks.ts publish 'plan-design-review'");
        expect(product).toContain("parax-plan.ts replace-tasks");
        expect(product).not.toContain("jq -nc");
    });
});
