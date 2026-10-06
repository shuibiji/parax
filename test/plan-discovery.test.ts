/**
 * @fileoverview 验证各工作流使用同一套确定性 Plan 选择规则
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

import {
    genPlanSelectionPolicy,
    type PlanSelectionMode,
} from "../scripts/resolvers/gen-plan-selection-policy.ts";

const ROOT = join(import.meta.dir, "..");
const MODES: Record<string, PlanSelectionMode> = {
    autoplan: "required",
    "plan-review": "plan-review",
    "plan-design-review": "plan-design-review",
    "plan-eng-review": "required",
    "plan-case": "required",
    implement: "choose",
    qa: "standalone",
    "qa-only": "standalone",
    review: "standalone",
    ship: "standalone",
    codex: "skip",
};

/**
 * 读取仓库文件
 * @param relativePath 仓库相对路径
 * @returns 文件内容
 */
function file(relativePath: string): string {
    return readFileSync(join(ROOT, relativePath), "utf8");
}

/**
 * 将空白压缩为单个空格
 * @param text 原始文本
 * @returns 压缩后的文本
 */
function flat(text: string): string {
    return text.replace(/\s+/g, " ");
}

describe("shared project Plan discovery", () => {
    test("an explicit or carried exact path precedes default selection", () => {
        const text = flat(genPlanSelectionPolicy("required"));
        const explicit = text.indexOf("user explicitly names a Plan path");
        const carried = text.indexOf("already carries an exact `PLAN_FILE`");
        const selection = text.indexOf("PARAX_PLAN_DEFAULT_SELECTION_BEGIN");

        expect(explicit).toBeGreaterThan(-1);
        expect(carried).toBeGreaterThan(explicit);
        expect(selection).toBeGreaterThan(carried);
        expect(text).toContain("Do not scan again");
        expect(text).toContain("silently replacing it would act on a different requirement");
    });

    test("the default is the current branch newest canonical filename", () => {
        const text = genPlanSelectionPolicy("required");
        expect(text).toContain("newest canonical filename");
        expect(text).toContain("not the newest mtime");
        expect(text).toContain("parax-slug.ts branch");
        expect(text).toContain("read-published \"$PLAN_FILE\"");
        expect(text).toContain("PLAN_SELECTED=%s");
        expect(text).not.toContain("ls -t");
    });

    test("older or mismatched work lists every parsed Plan before asking", () => {
        const text = flat(genPlanSelectionPolicy("required"));
        expect(text).toContain("asks for an older Plan");
        expect(text).toContain("asks to list Plans");
        expect(text).toContain("parsed goal does not match");
        expect(text).toContain("PLAN_CANDIDATE=%s");
        expect(text).toContain("planBase.sections.problemStatement");
        expect(text).toContain("Show every returned exact path");
        expect(text).toContain("interactive session ask the user which exact Plan applies");
        expect(text).toMatch(/spawned or headless session report BLOCKED/);
        expect(text).toContain("Never choose a candidate by position");
    });

    test("selection strictly reads once and retains one exact handoff path", () => {
        const text = flat(genPlanSelectionPolicy("required"));
        expect(text).toContain("Retain that complete object as `PLAN_SNAPSHOT`");
        expect(text).toContain("set `PLAN_FILE` from its exact `planPath`");
        expect(text).toContain("use only its `body` and typed fields for this run");
        expect(text).toContain("Do not reopen the durable file");
        expect(text).toContain("rescan after selection");
        expect(text).toContain("use `Supersedes` to choose a Plan");
        expect(text).toContain("Pass the same exact `PLAN_FILE` through every remaining stage");
    });

    for (const [skill, mode] of Object.entries(MODES)) {
        test(`${skill} template declares the intended selection mode`, () => {
            expect(file(`skills/${skill}/SKILL.md.tmpl`)).toContain(
                `{{PLAN_SELECTION_POLICY:${mode}}}`,
            );
        });

        test(`${skill} generated product contains its resolver output`, () => {
            expect(file(`skills/${skill}/SKILL.md`)).toContain(genPlanSelectionPolicy(mode, skill));
        });
    }
});
