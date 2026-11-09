/**
 * @fileoverview 验证各工作流使用同一套确定性 Plan 选择规则
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";

import {rewriteClaudeSkillInvocations} from "../scripts/host-docs.ts";
import {genPlanSelectionPolicy} from "../scripts/resolvers/gen-plan-selection-policy.ts";

const ROOT = join(import.meta.dir, "..");
// 有主模板的 Skill 名称，用于按构建的做法改写 Claude 调用名
const SKILL_NAMES = readdirSync(join(ROOT, "skills"))
    .filter((name) => existsSync(join(ROOT, "skills", name, "SKILL.md.tmpl")));
const MODES: Record<string, string> = {
    autoplan: "required",
    "plan-review": "plan-review",
    "plan-design-review": "plan-design-review",
    "plan-eng-review": "required",
    "plan-case-review": "required",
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
        const listing = text.indexOf("if the user asks to list Plans, says the selected or carried Plan is not the right one, or asks for an older Plan, use the candidate-listing block below, even when this workflow already carries a path");
        const carried = text.indexOf("already carries an exact `PLAN_FILE`");
        const selection = text.indexOf("PARAX_PLAN_DEFAULT_SELECTION_BEGIN");

        expect(explicit).toBeGreaterThan(-1);
        expect(listing).toBeGreaterThan(explicit);
        expect(carried).toBeGreaterThan(listing);
        expect(selection).toBeGreaterThan(carried);
        expect(text).toContain("Do not scan again");
        expect(text).toContain("silently replacing it would act on a different requirement");
    });

    test("the default is the most recently modified canonical Plan on the branch, then in the project", () => {
        const text = genPlanSelectionPolicy("required");
        expect(flat(text)).toContain("It selects the most recently modified canonical Plan for the current branch; when the branch has none, the most recently modified canonical Plan in the whole project. Equal modification times go to the later full path.");
        expect(text).toContain('parax-slug.ts" branch');
        expect(text).toContain("read-published \"$PLAN_FILE\"");
        expect(text).toContain("PLAN_SELECTED=%s");
    });

    test("a goal mismatch takes the no-plan exit instead of the candidate list", () => {
        expect(flat(genPlanSelectionPolicy("required"))).toContain("If they do not match, treat the result as `NO_PLAN` and follow the no-plan action above; do not open the candidate list.");
    });

    test("listing requests show every parsed Plan and let the user choose", () => {
        const text = flat(genPlanSelectionPolicy("required"));
        expect(text).toContain("When step 2 applies, run this block once.");
        expect(text).toContain("PLAN_CANDIDATE=%s");
        expect(text).toContain("Show every returned exact path with its parsed `planBase.sections.problemStatement` and ask the user which exact Plan applies.");
        expect(text).toContain("Never choose a candidate by position, modification time, or `Supersedes`.");
    });

    test("selection strictly reads once and retains one exact handoff path", () => {
        const text = flat(genPlanSelectionPolicy("required"));
        expect(text).toContain("The default-selection block already returned its strict snapshot; retain it instead of running this block again.");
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
            expect(file(`skills/${skill}/SKILL.md`)).toContain(rewriteClaudeSkillInvocations(genPlanSelectionPolicy(mode), SKILL_NAMES));
        });
    }
});
