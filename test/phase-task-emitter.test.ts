#!/usr/bin/env bun
/**
 * @fileoverview 验证三个规划评审产物在 Plan 发布后调用阶段任务 CLI
 */

import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

// 三个阶段任务生产者及其发布标记
const PRODUCERS = [
    {
        phase: "plan-review",
        path: "skills/plan-review/sections/review-sections.md",
        planPublished: "parax-plan.ts publish-revision",
    },
    {
        phase: "plan-design-review",
        path: "skills/plan-design-review/sections/review-sections.md",
        planPublished: "parax-plan.ts publish-revision",
    },
    {
        phase: "plan-eng-review",
        path: "skills/plan-eng-review/sections/review-sections.md",
        planPublished: "PLAN_REVISION_PUBLISHED",
    },
] as const;

/**
 * 读取生成的 Skill 产物
 * @param relative 仓库相对路径
 * @returns 产物正文
 */
function product(relative: string): string {
    return readFileSync(join(ROOT, relative), "utf8");
}

describe("phase task producer wiring", () => {
    for (const producer of PRODUCERS) {
        test(`${producer.phase} publishes JSONL only after the complete Plan`, () => {
            const text = product(producer.path);
            const planPublication = text.indexOf(producer.planPublished);
            const source = producer.phase === "plan-design-review" ? "$IMPLEMENTATION_TASKS_INPUT" : "$PLAN_FILE";
            const phasePublication = text.indexOf(
                `parax-phase-tasks.ts publish '${producer.phase}' "$PLAN_FILE" "${source}"`,
            );
            expect(planPublication, `${producer.path} omits Plan publication`).toBeGreaterThanOrEqual(0);
            expect(phasePublication, `${producer.path} omits phase publication`)
                .toBeGreaterThan(planPublication);
            if (producer.phase === "plan-design-review") {
                expect(text).not.toContain("parax-plan.ts replace-tasks");
                expect(text).toContain('parax-phase-tasks.ts read "$PHASE_TASKS_FILE"');
            } else {
                expect(text).toContain("parax-plan.ts replace-tasks");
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
        for (const producer of PRODUCERS) {
            const text = product(producer.path);
            for (const forbidden of [
                "jq -nc",
                "\nTASKS_FILE=",
                "TASKS_TMP=",
                "TASK_COUNT=",
                'mv -- "$TASKS_TMP"',
                '>> "$TASKS_TMP"',
            ]) {
                expect(text, `${producer.path}: ${forbidden}`).not.toContain(forbidden);
            }
        }
    });
});
