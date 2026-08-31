/**
 * @fileoverview 验证 Plan 相关搜索先严格解析全部候选再筛选
 */
import {afterEach, describe, expect, test} from "bun:test";
import {
    mkdirSync,
    mkdtempSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

import {slugify} from "../bin/parax-slug.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-plan.ts");
const dirs: string[] = [];

type Fixture = {
    repo: string;
    home: string;
    state: string;
    planDir: string;
};

type Result = {status: number; stdout: string; stderr: string};

/**
 * 创建隔离的 Git 仓库和 ParaX 状态目录
 * @returns 相关计划搜索夹具
 */
function fixture(): Fixture {
    const root = mkdtempSync(join(tmpdir(), "parax-related-plans-"));
    dirs.push(root);
    const repo = join(root, "repo");
    const home = join(root, "home");
    const state = join(root, "state");
    mkdirSync(repo, {recursive: true});
    mkdirSync(home, {recursive: true});
    mkdirSync(state, {recursive: true});
    const initialized = spawnSync("git", ["init", "-q", repo], {encoding: "utf8"});
    expect(initialized.status, initialized.stderr).toBe(0);
    return {
        repo,
        home,
        state,
        planDir: join(state, "projects", slugify(repo)),
    };
}

/**
 * 写入一个固定文件名的计划候选
 * @param fx 搜索夹具
 * @param stamp 文件时间戳
 * @param problem Problem Statement 正文
 * @returns 计划路径
 */
function writePlan(fx: Fixture, stamp: string, problem: string): string {
    mkdirSync(fx.planDir, {recursive: true});
    const path = join(fx.planDir, `tester-main-plan-${stamp}.md`);
    writeFileSync(
        path,
        `# Plan\n\n## Problem Statement\n${problem}\n\n## Recommended Approach\nUse the existing local convention.\n`,
    );
    return path;
}

/**
 * 运行相关计划搜索命令
 * @param fx 搜索夹具
 * @param args Plan 产物命令参数
 * @returns 子进程结果
 */
function run(
    fx: Fixture,
    args: string[] = ["find-related", "button"],
): Result {
    const result = spawnSync("bun", [CLI, ...args], {
        cwd: fx.repo,
        env: {
            ...process.env,
            HOME: fx.home,
            PARAX_STATE_ROOT: fx.state,
        },
        encoding: "utf8",
        timeout: 20_000,
    });
    return {
        status: result.status ?? -1,
        stdout: result.stdout ?? "",
        stderr: result.stderr ?? "",
    };
}

afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("related published Plan discovery", () => {
    test("returns a fixed empty list when the project has no Plan directory", () => {
        const fx = fixture();
        const result = run(fx);
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout)).toEqual({plans: []});
    });

    test("returns only fixed-string matches as closed strict snapshots", () => {
        const fx = fixture();
        const expected = writePlan(fx, "20260830-120000", "Change the primary button color.");
        writePlan(fx, "20260830-120001", "Add a background worker.");
        const result = run(fx, ["find-related", "button", "rounded"]);
        expect(result.status, result.stderr).toBe(0);
        const parsed = JSON.parse(result.stdout) as {plans: Array<Record<string, unknown>>};
        expect(parsed.plans).toHaveLength(1);
        expect(Object.keys(parsed.plans[0]!)).toEqual([
            "planPath",
            "body",
            "planBase",
            "failureModes",
            "implementationTasks",
            "decisionAuditTrail",
            "caseReport",
            "designEvidence",
            "proposedDesign",
            "approvedDesignDirection",
        ]);
        expect(parsed.plans[0]).toMatchObject({planPath: expected});
        expect(parsed.plans[0]!.body).toContain("Change the primary button color.");
    });

    test("rejects invalid keyword arguments before reading candidates", () => {
        for (const args of [
            ["find-related"],
            ["find-related", "button", "BUTTON"],
            ["find-related", " button"],
            ["find-related", "a", "b", "c", "d", "e", "f"],
        ]) {
            const fx = fixture();
            writePlan(fx, "20260830-120000", "Change the primary button color.");
            const result = run(fx, args);
            expect(result.status).toBe(2);
            expect(result.stdout).toBe("");
        }
    });
});
