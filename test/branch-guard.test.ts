/**
 * @fileoverview 验证 Implement、Review 和 Ship 共享受保护分支决策边界
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const WORKFLOWS = ["implement", "review", "ship"] as const;

/**
 * 读取工作流模板
 * @param skill Skill 名称
 * @returns 模板正文
 */
function template(skill: typeof WORKFLOWS[number]): string {
    return readFileSync(join(ROOT, "skills", skill, "SKILL.md.tmpl"), "utf8");
}

/**
 * 读取工作流生成产物
 * @param skill Skill 名称
 * @returns 生成正文
 */
function generated(skill: typeof WORKFLOWS[number]): string {
    return readFileSync(join(ROOT, "skills", skill, "SKILL.md"), "utf8");
}

describe("shared branch policy wiring", () => {
    for (const skill of ["implement", "review"] as const) {
        test(`${skill} checks branch policy before plan selection`, () => {
            const text = template(skill);
            const policy = text.indexOf("parax-branch-policy.ts status");
            const plan = text.indexOf("{{PLAN_SELECTION_POLICY");
            expect(policy, `${skill} is missing the branch policy check`).toBeGreaterThan(-1);
            expect(plan, `${skill} is missing plan selection`).toBeGreaterThan(-1);
            expect(policy).toBeLessThan(plan);
        });
    }

    for (const skill of WORKFLOWS) {
        test(`${skill} stops when the default branch is unknown`, () => {
            const text = template(skill);
            const normalized = text.replace(/\s+/g, " ");
            expect(normalized).toContain("Exit 3 or `base: null` → STOP");
            expect(normalized).toContain("Use the JSON only after exit 0, or after exit 3 with the command's closed status JSON");
            expect(normalized).toContain("Any other non-zero exit means the project branch settings are malformed or unreadable: STOP");
            expect(normalized).toContain("Never read `~/.parax/projects/$SLUG/config.json` directly");
            expect(normalized).toContain("configure `base_branch`");
            expect(normalized).toContain("never infer that the current branch is unprotected");
        });
    }
});

describe("Implement protected branch decision", () => {
    test("uses ask without a suggestion and smart with project inference", () => {
        const text = template("implement");
        expect(text).toContain("`ask` → do not generate or imply a suggestion");
        expect(text).toContain("`smart` → classify the work");
        expect(text).toContain("A) Create that exact branch (recommended)");
        expect(text).toContain("B) Use another complete branch name");
        expect(text).toContain("C) Stay on the current branch without committing or pushing");
        expect(text).toContain("D) Stop");
        expect(text).toContain("Exit 3 or `remote: \"unknown\"`");
        expect(text).toContain("do not run `git commit`, `git push`");
    });
});

describe("Review protected branch worktree", () => {
    test("reviews dirty protected branches but stops on an empty diff", () => {
        const text = template("review");
        expect(text).toContain("`protected: true` → continue when committed, staged, unstaged, or untracked work exists");
        expect(text).toContain("A clean protected branch still stops");
        expect(text).toContain("must create a feature branch");
    });
});

describe("Ship protected branch boundary", () => {
    test("requires a validated non-protected branch and blocks unknown remotes", () => {
        const text = template("ship");
        expect(text).toContain("`ask` → do not generate or imply a suggestion");
        expect(text).toContain("`smart` → classify the work");
        expect(text).toContain("A) Create that exact branch (recommended)");
        expect(text).toContain("B) Use another complete branch name");
        expect(text).toContain("C) Stop Ship");
        expect(text).toContain("Exit 3 or `remote: \"unknown\"`");
        expect(text).toContain("There is no stay-and-push option");
        expect(text).toMatch(/branch and working tree unchanged/);
    });

    test("rechecks protection immediately before push", () => {
        const text = template("ship");
        const guard = text.indexOf("**Hard branch guard:**");
        const push = text.indexOf("git push -u origin <branch-name>");
        expect(guard).toBeGreaterThan(-1);
        expect(push).toBeGreaterThan(-1);
        expect(guard).toBeLessThan(push);
        expect(text.slice(guard, push)).toContain("exits 3 or reports `base: null`, STOP");
        expect(text.slice(guard, push)).toContain("`protected: true`, STOP");
    });
});

describe("generated workflow parity", () => {
    for (const skill of WORKFLOWS) {
        test(`${skill} generated output carries the branch policy command`, () => {
            expect(generated(skill)).toContain("parax-branch-policy.ts status");
        });
    }

    for (const skill of ["implement", "ship"] as const) {
        test(`${skill} generated output carries ask smart and unknown-remote handling`, () => {
            const text = generated(skill);
            expect(text).toContain("`ask` → do not generate or imply a suggestion");
            expect(text).toContain("`smart` → classify the work");
            expect(text).toContain("Exit 3 or `remote: \"unknown\"`");
        });
    }
});
