/**
 * @fileoverview 验证阶段任务从计划节点到严格聚合写回的生产链路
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

describe("phase task producer to consumer lineage", () => {
    test("Autoplan consumes the strict phase family through the supported Plan writer", () => {
        const source = text("bin/parax-phase-tasks.ts");
        expect(source).toContain('"replace-tasks"');
        expect(source).toContain("phase task aggregate could not update staged Plan");
        const autoplan = text("skills/autoplan/SKILL.md");
        expect(autoplan).toContain('parax-phase-tasks.ts" aggregate-staged "$PLAN_FILE" "$PLAN_TEMP" "${AUTOPLAN_PHASES[@]}"');
        expect(autoplan).toContain('parax-phase-tasks.ts" read "$PHASE_TASKS_FILE"');
        expect(autoplan).toContain("After all reads succeed, use the same applicable phase names for the published-source merge");
        expect(autoplan).not.toContain('find "$TASKS_DIR"');
        expect(autoplan).not.toContain("jq -Rc 'fromjson?");
    });
});
