/*
 * @fileoverview Implement Review 和 Ship 必须共享受保护分支决策边界
 *
 * Tier: gate. Cost: free. Method: generated prose and template structural contracts.
 */
import {describe,expect,test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir,"..");
const WORKFLOWS = ["implement","review","ship"] as const;

/**
 * 读取工作流模板
 * @param skill Skill 名称
 * @returns 模板正文
 */
function template(skill: typeof WORKFLOWS[number]): string {
    return readFileSync(join(ROOT,"skills",skill,"SKILL.md.tmpl"),"utf8");
}

/**
 * 读取工作流生成产物
 * @param skill Skill 名称
 * @returns 生成正文
 */
function generated(skill: typeof WORKFLOWS[number]): string {
    return readFileSync(join(ROOT,"skills",skill,"SKILL.md"),"utf8");
}

describe("shared branch policy wiring",() => {
    for (const skill of ["implement","review"] as const) {
        test(`${skill} checks branch policy before plan selection`,() => {
            const text = template(skill);
            const policy = text.indexOf("parax-branch-policy.ts status");
            const plan = text.indexOf("{{PLAN_SELECTION_POLICY");
            expect(policy,`${skill} is missing the branch policy check`).toBeGreaterThan(-1);
            expect(plan,`${skill} is missing plan selection`).toBeGreaterThan(-1);
            expect(policy).toBeLessThan(plan);
        });
    }
});

describe("Implement protected branch decision",() => {
    test("offers create custom stay and stop choices",() => {
        const text = template("implement");
        expect(text).toContain("A) Create the suggested feature branch (recommended)");
        expect(text).toContain("B) Use another branch name");
        expect(text).toContain("C) Stay on the current branch without committing or pushing");
        expect(text).toContain("D) Stop");
        expect(text).toContain("do not run `git commit`, `git push`");
    });
});

describe("Review protected branch worktree",() => {
    test("reviews dirty protected branches but stops on an empty diff",() => {
        const text = template("review");
        expect(text).toContain("`protected: true` → continue when committed, staged, unstaged, or untracked work exists");
        expect(text).toContain("A clean protected branch still stops");
        expect(text).toContain("must create a feature branch");
    });
});

describe("Ship protected branch boundary",() => {
    test("requires a feature branch and has no direct protected push option",() => {
        const text = template("ship");
        expect(text).toContain("A) Create the suggested feature branch (recommended)");
        expect(text).toContain("B) Use another branch name");
        expect(text).toContain("C) Stop Ship");
        expect(text).toContain("There is no stay-and-push option");
        expect(text).toMatch(/working tree\s+unchanged/);
    });

    test("rechecks protection immediately before push",() => {
        const text = template("ship");
        const guard = text.indexOf("**Hard branch guard:**");
        const push = text.indexOf("git push -u origin <branch-name>");
        expect(guard).toBeGreaterThan(-1);
        expect(push).toBeGreaterThan(-1);
        expect(guard).toBeLessThan(push);
        expect(text.slice(guard,push)).toContain("`protected: true`, STOP");
    });
});

describe("generated workflow parity",() => {
    for (const skill of WORKFLOWS) {
        test(`${skill} generated output carries the branch policy command`,() => {
            expect(generated(skill)).toContain("parax-branch-policy.ts status");
        });
    }
});
