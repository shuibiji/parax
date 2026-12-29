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

describe("shared branch guard wiring", () => {
    const settingsRule = "Read and update project branch settings only through `parax-branch-guard.ts`. "
        + "Never query or patch `~/.parax/parax.db` directly or recover partial settings with shell text tools.";

    test("Implement keeps the selected requirement before branch preflight and production writes", () => {
        const text = template("implement");
        const selection = text.indexOf("{{PLAN_SELECTION_POLICY");
        const policy = text.indexOf('parax-branch-guard.ts" status');
        expect(selection).toBeGreaterThan(-1);
        expect(policy).toBeGreaterThan(selection);
        expect(text.slice(selection, policy)).toContain("Check the branch before the first business-code mutation");
        expect(text.slice(policy)).toContain("retaining the chosen Plan");
        expect(text).toContain("Use the closed JSON only on exit 0 or 3");
        expect(text).toContain("report the actual settings/read error and stop production writes");
        expect(text).toContain(settingsRule);
        expect(text).toContain("Exit 3 or `base: null`: stop production writes");
    });

    test("Review checks branch policy before plan selection", () => {
        const text = template("review");
        const policy = text.indexOf('parax-branch-guard.ts" status');
        expect(policy).toBeGreaterThan(-1);
        expect(text.indexOf("{{PLAN_SELECTION_POLICY")).toBeGreaterThan(policy);
        expect(text).toContain("Use exit 0 and the closed JSON; exit 3 or `base: null` means no known base");
        expect(text).toContain("On an unknown base, detached HEAD or malformed policy, report the diagnostic and stop before review");
    });

    test("Ship stops when the default branch is unknown", () => {
        const normalized = template("ship").replace(/\s+/g, " ");
        expect(normalized).toContain("Exit 3 or `base: null` → STOP");
        expect(normalized).toContain("Use the JSON only after exit 0, or after exit 3 with the command's closed status JSON");
        expect(normalized).toContain("Any other non-zero exit: STOP and report the actual settings or Git diagnostic.");
        expect(normalized).toContain("Only exit 2 with `valid: false` on stdout means the name is invalid");
        expect(normalized).toContain(settingsRule);
        expect(normalized).toContain("configure `base_branch`");
        expect(normalized).toContain("never infer that the current branch is unprotected");
    });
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
        expect(text).toContain("Both protected and feature branches can have work");
        expect(text).toContain("Only `none / none / complete` means nothing to review: finish without checklists, outside review or a review row");
        expect(text).toContain("Do not create a branch or worktree, commit, push");
    });
});

describe("Ship protected branch boundary", () => {
    test("requires a validated non-protected branch and blocks unknown remotes", () => {
        const source = template("ship");
        const text = source.slice(source.indexOf("## Step 1: Pre-flight"), source.indexOf("{{BASE_BRANCH_DETECT}}"));
        expect(text).toContain("`ask` → do not generate or imply a suggestion");
        expect(text).toContain("`smart` → classify the work");
        const suggest = text.indexOf("parax-branch-guard.ts suggest");
        const validate = text.indexOf("parax-branch-guard.ts validate");
        expect(suggest).toBeGreaterThan(-1);
        expect(validate).toBeGreaterThan(-1);
        const candidate = text.indexOf("`protected: false`", Math.max(suggest, validate));
        expect(candidate).toBeGreaterThan(Math.max(suggest, validate));
        const reuse = text.indexOf("explicit confirmation", candidate);
        expect(reuse).toBeGreaterThan(candidate);
        expect(text.indexOf("git switch <name>")).toBeGreaterThan(reuse);
        const create = text.indexOf("A) Create that exact branch (recommended)");
        expect(create).toBeGreaterThan(candidate);
        expect(text.indexOf("git switch -c <name>")).toBeGreaterThan(create);
        expect(text).toContain("B) Use another complete branch name");
        expect(text).toContain("C) Stop Ship");
        expect(text).toContain("Exit 3 or `remote: \"unknown\"`");
        expect(text).toContain("There is no stay-and-push option");
        expect(text).toMatch(/branch and working tree unchanged/);
    });

    test("Ship freezes the Plan before branch admission and resolves the delivery base once before comparison", () => {
        const text = template("ship");
        const detector = "{{BASE_BRANCH_DETECT}}";
        expect(text.split(detector)).toHaveLength(2);
        const switched = "On the admitted branch, after any approved switch succeeds:";
        const lastSwitch = Math.max(text.indexOf("git switch <name>"), text.indexOf("git switch -c <name>"));
        expect(text.indexOf(switched)).toBeGreaterThan(lastSwitch);
        const stages = [
            "`PLAN_BASE=none`", "{{SECTION_INDEX:ship}}", "## Step 1: Pre-flight", 'parax-branch-guard.ts" status',
            `SHIP_POLICY_BASE=$(jq -r '.base' <<<"$BRANCH_STATUS")`, switched, detector, "`git status -uall`",
            "git diff <comparison-ref>...HEAD", "git log <comparison-ref>..HEAD", "{{REVIEW_DASHBOARD}}", "git fetch origin <base>",
        ];
        let previous = -1;
        for (const stage of stages) {
            const position = text.indexOf(stage);
            expect(position).toBeGreaterThan(previous);
            previous = position;
        }
        const comparison = text.slice(text.indexOf("`git status -uall`"), text.indexOf("{{REVIEW_DASHBOARD}}"));
        expect(comparison).toContain("Use `refs/heads/<base>` as `<comparison-ref>` when the local branch exists, otherwise use `refs/remotes/origin/<base>`.");
        expect(comparison).toContain("If neither ref is available, report the Git error without fetching ahead of Step 3.");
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
        test(`${skill} generated output carries the branch guard command`, () => {
            expect(generated(skill)).toMatch(/parax-branch-guard\.ts"? status/);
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
