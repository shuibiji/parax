/**
 * @fileoverview 验证规划设计评审通过同一个严格写入器发布阶段任务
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
    test("Plan Design Review publishes through the same strict family writer", () => {
        const product = text("skills/plan-design-review/sections/review-sections.md");
        expect(product).toContain(`parax-phase-tasks.ts" publish 'plan-design-review' "$PLAN_FILE" "$PLAN_FILE"`);
        expect(product).toContain('parax-plan.ts" replace-tasks');
        expect(product).not.toContain("jq -nc");
    });
});
