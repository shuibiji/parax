/**
 * @fileoverview 验证共享 Plan 选择规则的确定性文件选择和严格读取
 */
import {afterEach, describe, expect, test} from "bun:test";
import {
    mkdirSync,
    mkdtempSync,
    rmSync,
    utimesSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {replacePlanBase} from "../lib/plan-artifact.ts";
import {genPlanSelectionPolicy} from "../scripts/resolvers/gen-plan-selection-policy.ts";
import {slugify} from "../bin/parax-slug.ts";

const ROOT = join(import.meta.dir, "..");
const directories: string[] = [];

interface Fixture {
    repo: string;
    stateRoot: string;
    planDir: string;
    slug: string;
}

/**
 * 在隔离目录中运行 Git 命令
 * @param repo Git 仓库目录
 * @param args Git 参数
 */
function git(repo: string, ...args: string[]): void {
    const result = Bun.spawnSync(["git", ...args], {
        cwd: repo,
        env: {
            ...process.env,
            GIT_AUTHOR_NAME: "tester",
            GIT_AUTHOR_EMAIL: "tester@example.test",
            GIT_COMMITTER_NAME: "tester",
            GIT_COMMITTER_EMAIL: "tester@example.test",
        },
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
}

/**
 * 创建隔离的仓库和 Plan 状态目录
 * @returns 测试夹具
 */
function fixture(): Fixture {
    const repo = mkdtempSync(join(tmpdir(), "parax-plan-selection-"));
    directories.push(repo);
    const stateRoot = join(repo, "state");
    const slug = slugify(repo);
    const planDir = join(stateRoot, "projects", slug);
    mkdirSync(planDir, {recursive: true});
    mkdirSync(join(repo, "home"), {recursive: true});
    mkdirSync(join(repo, "tmp"), {recursive: true});
    git(repo, "init", "-q", "-b", "main");
    return {repo, stateRoot, planDir, slug};
}

/**
 * 写入一份符合固定节点合同的 Plan
 * @param fx 测试夹具
 * @param name Plan 文件名
 * @param problem Problem Statement 正文
 * @returns Plan 文件路径
 */
function writePlan(fx: Fixture, name: string, problem: string): string {
    const path = join(fx.planDir, name);
    const body = replacePlanBase("# Plan\n", {
        supersedes: null,
        restorePoint: null,
        sections: {
            problemStatement: problem,
            motivation: null,
            constraints: null,
            narrowestWedge: "Keep the test inside the Plan selection contract.",
            nonGoals: null,
            premises: null,
            approachesConsidered: null,
            recommendedApproach: "Use the selected canonical Plan.",
            risksAndDrawbacks: null,
            dependencies: null,
            openQuestions: null,
            successCriteria: null,
            distributionPlan: null,
            nextSteps: null,
        },
        independentReviewEvidence: null,
    });
    writeFileSync(path, body, "utf8");
    return path;
}

/**
 * 提取带指定标记的生成 Bash 块
 * @param marker Bash 块起始标记
 * @returns Bash 正文
 */
function policyBlock(marker: string): string {
    const policy = genPlanSelectionPolicy("required");
    const matched = new RegExp(
        `\\x60\\x60\\x60bash\\n(# ${marker}[\\s\\S]*?)\\n\\x60\\x60\\x60`,
    ).exec(policy);
    expect(matched, `${marker} block is missing`).not.toBeNull();
    return matched![1]!;
}

/**
 * 运行生成的 Plan 选择 Bash 块
 * @param fx 测试夹具
 * @param block Bash 正文
 * @returns 退出码和输出
 */
function runBlock(fx: Fixture, block: string): {exitCode: number; stdout: string; stderr: string} {
    const result = Bun.spawnSync(["bash", "-c", block], {
        cwd: fx.repo,
        env: {
            ...process.env,
            HOME: join(fx.repo, "home"),
            PARAX_ROOT: ROOT,
            PARAX_STATE_ROOT: fx.stateRoot,
            SLUG: fx.slug,
            TMPDIR: join(fx.repo, "tmp"),
            _BRANCH: "main",
        },
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        exitCode: result.exitCode ?? -1,
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
    };
}

afterEach(() => {
    for (const directory of directories.splice(0)) {
        rmSync(directory, {recursive: true, force: true});
    }
});

describe("deterministic Plan selection", () => {
    test("selects the current branch's most recently modified Plan instead of the newest filename", () => {
        const fx = fixture();
        const older = writePlan(
            fx,
            "tester--main-plan-20260820-090000.md",
            "Older requirement.",
        );
        const newer = writePlan(
            fx,
            "tester--main-plan-20260820-120000.md",
            "Current requirement.",
        );
        writePlan(
            fx,
            "tester--other-plan-20260820-130000.md",
            "Other branch requirement.",
        );
        utimesSync(older, new Date(2030, 0, 1), new Date(2030, 0, 1));
        utimesSync(newer, new Date(2020, 0, 1), new Date(2020, 0, 1));

        const result = runBlock(fx, policyBlock("PARAX_PLAN_DEFAULT_SELECTION_BEGIN"));

        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.stdout).toContain(`PLAN_SELECTED=${older}\n`);
        expect(result.stdout).toContain('"problemStatement":"Older requirement."');
        expect(result.stdout).not.toContain(`PLAN_SELECTED=${newer}\n`);
    });

    test("falls back to the project Plan when the current branch has none", () => {
        const fx = fixture();
        const other = writePlan(
            fx,
            "tester--other-plan-20260820-120000.md",
            "Other branch requirement.",
        );

        const result = runBlock(fx, policyBlock("PARAX_PLAN_DEFAULT_SELECTION_BEGIN"));

        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.stdout).toContain(`PLAN_SELECTED=${other}\n`);
        expect(result.stdout).toContain('"problemStatement":"Other branch requirement."');
    });

    test("lists every canonical Plan with its parsed Problem Statement", () => {
        const fx = fixture();
        const first = writePlan(
            fx,
            "tester--main-plan-20260820-090000.md",
            "First requirement.",
        );
        const second = writePlan(
            fx,
            "tester--other-plan-20260820-120000.md",
            "Second requirement.",
        );

        const result = runBlock(fx, policyBlock("PARAX_PLAN_CANDIDATE_LIST_BEGIN"));

        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.stdout).toContain(`PLAN_CANDIDATE=${first}\n`);
        expect(result.stdout).toContain(`PLAN_CANDIDATE=${second}\n`);
        expect(result.stdout).toContain('"problemStatement":"First requirement."');
        expect(result.stdout).toContain('"problemStatement":"Second requirement."');
    });

    test("stops candidate listing when one canonical file is malformed", () => {
        const fx = fixture();
        writePlan(
            fx,
            "tester--main-plan-20260820-090000.md",
            "Valid requirement.",
        );
        writeFileSync(
            join(fx.planDir, "tester--main-plan-20260820-120000.md"),
            "# Plan\n\n## Unknown\n\nBroken.\n",
            "utf8",
        );

        const result = runBlock(fx, policyBlock("PARAX_PLAN_CANDIDATE_LIST_BEGIN"));

        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("INVALID_PLAN_ARTIFACT");
    });

    test("keeps explicit and carried paths ahead of every scan", () => {
        const policy = genPlanSelectionPolicy("required");
        const explicit = policy.indexOf("user explicitly names a Plan path");
        const carried = policy.indexOf("already carries an exact `PLAN_FILE`");
        const defaultSelection = policy.indexOf("PARAX_PLAN_DEFAULT_SELECTION_BEGIN");

        expect(explicit).toBeGreaterThan(-1);
        expect(carried).toBeGreaterThan(explicit);
        expect(defaultSelection).toBeGreaterThan(carried);
        expect(policy).toContain("Do not scan again");
        expect(policy).toContain("use `Supersedes` to choose a Plan");
    });
});
