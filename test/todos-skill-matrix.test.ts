/**
 * @fileoverview 验证所有生产 Skill 的 TODO 访问分类和接线
 */
// Tier: gate · Cost: free · Method: completeness registry and mutation guard.
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync, readdirSync, statSync} from "node:fs";
import {join} from "node:path";

import {
    TODOS_SKILL_ACCESS,
    validateTodosSkillAccess,
    type TodosSkillAccess,
} from "../scripts/resolvers/gen-todos-policy.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 列出带模板的生产 Skill
 * @returns 排序后的 Skill 名称
 */
function skills(): string[] {
    return readdirSync(join(ROOT, "skills"), {withFileTypes: true})
        .filter((entry) => entry.isDirectory())
        .filter((entry) => existsSync(join(ROOT, "skills", entry.name, "SKILL.md.tmpl")))
        .map((entry) => entry.name)
        .sort();
}

/**
 * 读取指定 Skill 的全部模板正文
 * @param skill Skill 名称
 * @returns 合并后的模板正文
 */
function templates(skill: string): string {
    const root = join(ROOT, "skills", skill);
    const paths: string[] = [];

    /**
     * 递归收集模板文件
     * @param dir 当前目录
     */
    const walk = (dir: string): void => {
        for (const entry of readdirSync(dir)) {
            const path = join(dir, entry);
            if (statSync(path).isDirectory()) {
                walk(path);
            } else if (path.endsWith(".md.tmpl")) {
                paths.push(path);
            }
        }
    };
    walk(root);
    return paths.sort().map((path) => readFileSync(path, "utf8")).join("\n");
}

describe("TODOS Skill access matrix", () => {
    test("classifies every production Skill exactly once", () => {
        expect(validateTodosSkillAccess(skills())).toEqual([]);
        expect(Object.keys(TODOS_SKILL_ACCESS).sort()).toEqual(skills());
    });

    test("the completeness guard fails when one classification is removed", () => {
        const mutated: Record<string, TodosSkillAccess> = {...TODOS_SKILL_ACCESS};
        delete mutated.review;
        expect(validateTodosSkillAccess(skills(), mutated)).toContain(
            "missing TODO access classification for review",
        );
    });

    test("ignored Skills do not acquire a TODO policy placeholder", () => {
        for (const [skill, access] of Object.entries(TODOS_SKILL_ACCESS)) {
            if (access === "ignore") {
                expect(templates(skill), skill).not.toContain("{{TODOS_POLICY:");
            }
        }
    });

    test("planning, review, and Ship templates carry the shared policy at the owning stage", () => {
        const expected: Record<string, string[]> = {
            autoplan: ["{{TODOS_POLICY:read}}", "{{TODOS_POLICY:add}}"],
            plan: ["{{TODOS_POLICY:read}}", "{{TODOS_POLICY:add}}"],
            "plan-review": ["{{TODOS_POLICY:read}}", "{{TODOS_POLICY:add}}"],
            "plan-eng-review": ["{{TODOS_POLICY:read}}", "{{TODOS_POLICY:add}}"],
            "plan-design-review": ["{{TODOS_POLICY:read}}", "{{TODOS_POLICY:add}}"],
            review: ["{{TODOS_POLICY:review}}"],
            ship: ["{{TODOS_POLICY:ship}}"],
        };
        for (const [skill, tokens] of Object.entries(expected)) {
            const text = templates(skill);
            for (const token of tokens) {
                expect(text, `${skill} is missing ${token}`).toContain(token);
            }
        }
    });
});
