#!/usr/bin/env bun
/**
 * @fileoverview 验证四个规划评审产物在 Plan 发布后调用阶段任务 CLI
 */

import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

// 提交独立阶段任务的规划评审
const PRODUCERS = ["plan-review", "plan-design-review", "plan-case-review", "plan-eng-review"] as const;

/**
 * 读取生成的 Skill 产物
 * @param relative 仓库相对路径
 * @returns 产物正文
 */
function product(relative: string): string {
    return readFileSync(join(ROOT, relative), "utf8");
}

describe("phase task producer wiring", () => {
    for (const phase of PRODUCERS) {
        test(`${phase} publishes a task batch only after the complete Plan`, () => {
            const text = product(`skills/${phase}/sections/review-sections.md`);
            const taskStaging = text.search(/parax-plan\.ts"? replace-tasks/);
            const planPublication = text.search(/parax-plan\.ts"? publish-revision/);
            const phasePublication = text.indexOf(`parax-phase-tasks.ts" publish '${phase}' "$PLAN_FILE" "$PLAN_FILE"`);
            expect(taskStaging).toBeGreaterThanOrEqual(0);
            expect(planPublication).toBeGreaterThan(taskStaging);
            expect(phasePublication).toBeGreaterThan(planPublication);
            if (phase === "plan-eng-review") {
                const beforeTasks = text.slice(planPublication, phasePublication);
                expect(beforeTasks).toContain('publish-revision "$PLAN_FILE" "$PLAN_TEMP" || exit $?\nPLAN_SNAPSHOT=$(bun "${PARAX_ROOT}/bin/parax-plan.ts" read-published "$PLAN_FILE") || exit $?');
            }
            if (phase === "plan-design-review" || phase === "plan-case-review") {
                expect(text.indexOf('parax-phase-tasks.ts" read "$PHASE_TASKS_RUN_ID"')).toBeGreaterThan(phasePublication);
            }
        });
    }

    test("plan-review publishes both effort values from its typed task node", () => {
        const text = product("skills/plan-review/sections/review-sections.md");
        expect(text).toContain('"effortHuman": "~2h"');
        expect(text).toContain('"effortCc": "~45min"');
        expect(text).toContain("Human effort: ~2h");
        expect(text).toContain("Claude Code effort: ~45min");
    });

    test("no producer constructs or publishes JSONL in shell", () => {
        for (const phase of PRODUCERS) {
            const text = product(`skills/${phase}/sections/review-sections.md`);
            for (const forbidden of [
                "jq -nc",
                "\nTASKS_FILE=",
                "TASKS_TMP=",
                "TASK_COUNT=",
                'mv -- "$TASKS_TMP"',
                '>> "$TASKS_TMP"',
            ]) {
                expect(text, `${phase}: ${forbidden}`).not.toContain(forbidden);
            }
        }
    });
});
