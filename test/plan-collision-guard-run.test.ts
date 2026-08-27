/**
 * @fileoverview 验证来源键重叠时的项目计划选择安全
 *
 * Tier: gate. Cost: free. Method: synthetic candidates passed to the production locator.
 */
import {describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {locate, selectPlan} from "../bin/parax-plan-locate.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 在临时目录中创建计划并执行检查
 * @param names 计划文件名
 * @param check 使用计划目录的检查函数
 */
function withPlans(names: string[], check: (dir: string) => void): void {
    const dir = mkdtempSync(join(tmpdir(), "parax-plan-provenance-"));
    try {
        for (const name of names) {
            writeFileSync(join(dir, name), "# Plan\n");
        }
        check(dir);
    } finally {
        rmSync(dir, {recursive: true, force: true});
    }
}

describe("overlapping plan provenance keys", () => {
    test("the former branch collision hard stop is retired", () => {
        const plan = readFileSync(join(ROOT, "skills", "plan", "SKILL.md"), "utf8");
        expect(plan).not.toContain("KEY_COLLISION");
        expect(plan).not.toContain("rename one (`git branch -m <old> <new>`)");
        expect(plan).toMatch(/branch.*(?:origin|provenance)/i);
    });

    test("an exact current-origin candidate wins without claiming other plans", () => {
        withPlans([
            "wujq-b-plan-20260820-100000.md",
            "wujq-a-b-plan-20260820-110000.md",
        ], (dir) => {
            const result = locate({dir, branchKey: "b", branchKeys: ["b", "a-b"]});
            const selection = selectPlan(result);
            expect(selection.reason).toBe("origin");
            expect(selection.selected).toBe(join(dir, "wujq-b-plan-20260820-100000.md"));
            expect(selection.candidates).toContain(join(dir, "wujq-a-b-plan-20260820-110000.md"));
        });
    });

    test("overlapping provenance cannot make the locator guess among project plans", () => {
        withPlans([
            "wujq-b-plan-20260820-100000.md",
            "wujq-a-b-plan-20260820-110000.md",
        ], (dir) => {
            const result = locate({dir, branchKey: "feature", branchKeys: ["feature", "b", "a-b"]});
            const selection = selectPlan(result);
            expect(selection.reason).toBe("choice-required");
            expect(selection.selected).toBeNull();
            expect(selection.candidates).toHaveLength(2);
        });
    });

    test("one project candidate remains usable after leaving its origin branch", () => {
        withPlans(["wujq-a-b-plan-20260820-110000.md"], (dir) => {
            const selection = selectPlan(locate({
                dir,
                branchKey: "feature",
                branchKeys: ["feature", "a-b"],
            }));
            expect(selection.reason).toBe("only-project-candidate");
            expect(selection.selected).toBe(join(dir, "wujq-a-b-plan-20260820-110000.md"));
        });
    });

    test("candidate order uses filename timestamps rather than mutable mtime", () => {
        withPlans([
            "wujq-main-plan-20260820-090000.md",
            "wujq-main-plan-20260820-120000.md",
        ], (dir) => {
            const result = locate({dir, branchKey: "feature", branchKeys: ["main", "feature"]});
            expect(selectPlan(result).candidates).toEqual([
                join(dir, "wujq-main-plan-20260820-120000.md"),
                join(dir, "wujq-main-plan-20260820-090000.md"),
            ]);
        });
    });
});
