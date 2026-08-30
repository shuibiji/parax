/**
 * @fileoverview 验证各工作流选择同一份明确的项目计划
 */
// 层级：gate · 成本：免费 · 方法：检查解析器输出和生成产物
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genPlanSelectionPolicy, type PlanSelectionMode} from "../scripts/resolvers/gen-plan-selection-policy.ts";

const ROOT = join(import.meta.dir, "..");
const MODES: Record<string, PlanSelectionMode> = {
    autoplan: "required",
    "plan-review": "required",
    "plan-eng-review": "required",
    "plan-case": "required",
    implement: "choose",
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

describe("shared project-plan discovery", () => {
    test("an active or user-named exact path precedes scanning", () => {
        const text = genPlanSelectionPolicy("required");
        const exact = text.indexOf("active plan path");
        const unreadable = text.indexOf("If it cannot be read");
        const locator = text.indexOf("parax-plan-locate.ts");
        expect(exact).toBeGreaterThan(-1);
        expect(unreadable).toBeGreaterThan(exact);
        expect(locator).toBeGreaterThan(unreadable);
        expect(text).toContain("keep that exact path and do not scan");
        expect(text).toContain("silently substituting another plan would act on the wrong requirement");
    });

    test("candidate ambiguity never becomes a newest-file guess", () => {
        const text = genPlanSelectionPolicy("required");
        expect(text).toContain("Show every candidate");
        expect(text).toContain("never select the first or newest candidate");
        expect(text).toContain("interactive session use AskUserQuestion");
        expect(text).toMatch(/spawned or headless session[\s\S]*BLOCKED/);
    });

    test("selection checks full-plan relevance instead of filename metadata", () => {
        const text = flat(genPlanSelectionPolicy("required"));
        expect(text).toContain("Read the selected plan in full");
        expect(text).toContain("confirm that its stated goal matches the current request or work");
        expect(text).toContain("filename, branch hint, timestamp, or mtime is not proof of relevance");
    });

    for (const [skill, mode] of Object.entries(MODES)) {
        test(`${skill} template declares the intended selection mode`, () => {
            expect(file(`skills/${skill}/SKILL.md.tmpl`)).toContain(`{{PLAN_SELECTION_POLICY:${mode}}}`);
        });

        test(`${skill} generated product contains its resolver output`, () => {
            expect(file(`skills/${skill}/SKILL.md`)).toContain(genPlanSelectionPolicy(mode));
        });
    }

    test("the shared policy treats branch text as provenance rather than ownership", () => {
        const policies = Object.values(MODES).map((mode) => flat(genPlanSelectionPolicy(mode)));
        for (const text of policies) {
            expect(text).toContain("origin hint, not ownership");
            expect(text).toContain("may remain active after a branch switch");
            expect(text).not.toContain("plan for THIS branch");
        }
    });
});
