/**
 * @fileoverview 验证各工作流使用同一套确定性 Plan 选择规则
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {genPlanSelectionPolicy} from "../scripts/resolvers/gen-plan-selection-policy.ts";

const ROOT = join(import.meta.dir, "..");
const MODES: Record<string, [mode: string, section?: string]> = {
    autoplan: ["required"],
    "plan-review": ["plan-review"],
    "plan-design-review": ["plan-design-review"],
    "plan-eng-review": ["required"],
    "plan-case-review": ["required"],
    implement: ["choose"],
    "design-consultation": ["choose", "intake-and-system"],
    "design-html": ["standalone"],
    "design-shotgun": ["explicit", "feedback-and-approval"],
    qa: ["standalone", "intake"],
    "qa-only": ["standalone", "intake"],
    review: ["standalone"],
    ship: ["standalone"],
    codex: ["skip"],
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
        const explicit = text.indexOf("user explicitly names a Plan reference");
        const listing = text.indexOf("if the user asks to list Plans, says the selected or carried Plan is not the right one, or asks for an older Plan, use the candidate-listing block below, even when this workflow already carries a reference");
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
        expect(flat(text)).toContain("It selects the most recently modified canonical Plan for the current branch; when the branch has none, the most recently modified canonical Plan in the whole project. Equal update times go to the later Plan key.");
        expect(text).toContain('parax-plan.ts" select-default');
        expect(text).toContain("read-published \"$PLAN_FILE\"");
        expect(text).toContain("PLAN_SNAPSHOT=${_PLAN_RESULT");
    });

    test("a goal mismatch takes the no-plan exit instead of the candidate list", () => {
        expect(flat(genPlanSelectionPolicy("required"))).toContain("If they do not match, treat the result as `NO_PLAN` and follow the no-plan action above; do not open the candidate list.");
    });

    test("listing requests show every Plan summary and let the user choose", () => {
        const text = flat(genPlanSelectionPolicy("required"));
        expect(text).toContain("When step 2 applies, run this block once.");
        expect(text).toContain('parax-plan.ts" list');
        expect(text).toContain("show each exact reference with its parsed `planBase.title` and `planBase.sections.problemStatement` and ask the user which Plan to use. Set `PLAN_FILE` to the reference they choose.");
        expect(text).toContain("Never choose a candidate by position, modification time, or `Supersedes`.");
    });

    test("selection strictly reads once and retains one exact handoff path", () => {
        const text = flat(genPlanSelectionPolicy("required"));
        expect(text).toContain("The default-selection block already returned its strict snapshot; retain it instead of running this block again.");
        expect(text).toContain("Retain that complete object as `PLAN_SNAPSHOT`");
        expect(text).toContain("set `PLAN_FILE` from its exact `planPath`");
        expect(text).toContain("use only its `body` and typed fields for this run");
        expect(text).toContain("Do not reopen the durable Plan");
        expect(text).toContain("rescan after selection");
        expect(text).toContain("use `Supersedes` to choose a Plan");
    });

    for (const [skill, [mode, section]] of Object.entries(MODES)) {
        const entry = `skills/${skill}/SKILL.md.tmpl`;
        const selection = section ? `skills/${skill}/sections/${section}.md.tmpl` : entry;
        test(`${skill} template declares the intended selection mode`, () => {
            if (section) {
                expect(file(entry)).toContain(`{{SECTION:${section}}}`);
            }
            expect(file(selection)).toContain(
                `{{PLAN_SELECTION_POLICY:${mode}}}`,
            );
        });

        test(`${skill} selection placeholder expands through the public renderer`, () => {
            const placeholder = file(selection)
                .match(/\{\{PLAN_SELECTION_POLICY:[\w-]+\}\}/)?.[0];
            expect(placeholder).toBeDefined();
            expect(renderTemplate(placeholder!, skill)).toBe(genPlanSelectionPolicy(mode));
        });
    }
});
