// Tier: gate · Cost: free · Method: production CLI subprocesses in isolated Git repositories
/**
 * @fileoverview 验证分支策略命令的基线探测保护判断和引用冲突
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";
import {
    lifecycleEnvironment,
    type LifecycleEnvironment,
} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-branch-policy.ts");

let sandbox = UNINITIALIZED_DIR;
let repo = UNINITIALIZED_DIR;
let remote = UNINITIALIZED_DIR;
let env: LifecycleEnvironment;

/**
 * 在夹具仓库执行 Git 命令
 * @param cwd Git 工作目录
 * @param args Git 参数
 * @returns 去除首尾空白的标准输出
 */
function git(cwd: string, ...args: string[]): string {
    const result = Bun.spawnSync(["git", ...args], {
        cwd,
        env: {
            ...process.env,
            ...env,
            GIT_AUTHOR_NAME: "branch fixture",
            GIT_AUTHOR_EMAIL: "branch@fixture.test",
            GIT_COMMITTER_NAME: "branch fixture",
            GIT_COMMITTER_EMAIL: "branch@fixture.test",
        },
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    return result.stdout.toString().trim();
}

/**
 * 运行生产分支策略命令
 * @param args 命令参数
 * @returns 退出码和输出
 */
function run(...args: string[]): {
    exitCode: number;
    stdout: string;
    stderr: string;
} {
    const result = Bun.spawnSync([
        process.execPath,
        CLI,
        ...args,
        "--project",
        repo,
        "--slug",
        "owner-repo",
    ], {
        cwd: repo,
        env: {...process.env, ...env},
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        exitCode: result.exitCode,
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
    };
}

beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-branch-cli-"));
    repo = join(sandbox, "repo");
    remote = join(sandbox, "origin.git");
    mkdirSync(repo, {recursive: true});
    env = lifecycleEnvironment(sandbox);
    git(sandbox, "init", "--bare", "--initial-branch=main", remote);
    git(repo, "init", "--initial-branch=main");
    writeFileSync(join(repo, "README.md"), "fixture\n");
    git(repo, "add", "README.md");
    git(repo, "commit", "-m", "seed");
    git(repo, "remote", "add", "origin", remote);
    git(repo, "push", "-u", "origin", "main");
});

afterEach(() => {
    rmSync(sandbox, {recursive: true, force: true});
});

describe("branch policy CLI", () => {
    test("uses origin HEAD and marks the default branch protected", () => {
        git(repo, "remote", "set-head", "origin", "main");
        const result = run("status");
        expect(result.exitCode, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout)).toMatchObject({
            current: "main",
            detached: false,
            base: "main",
            protected: true,
        });
    });

    test("honors configured base wildcard protection and project naming", () => {
        mkdirSync(join(repo, ".parax"), {recursive: true});
        writeFileSync(
            join(repo, ".parax", "config.json"),
            JSON.stringify({
                version: 1,
                base_branch: "trunk",
                protected_branches: ["develop", "release/*"],
                branch_naming: {
                    mode: "project",
                    pattern: "{ticket}-{slug}",
                },
            }),
        );
        git(repo, "switch", "-c", "release/2.0");

        const status = run("status");
        expect(status.exitCode, status.stderr).toBe(0);
        expect(JSON.parse(status.stdout)).toMatchObject({
            current: "release/2.0",
            base: "trunk",
            protected: true,
            protectedPatterns: ["develop", "release/*"],
        });
        const suggestion = run(
            "suggest",
            "--type",
            "feat",
            "--text",
            "routing scope",
            "--ticket",
            "PROJ-42",
        );
        expect(suggestion.exitCode, suggestion.stderr).toBe(0);
        expect(JSON.parse(suggestion.stdout)).toEqual({
            name: "PROJ-42-routing-scope",
            local: false,
            remote: false,
        });
    });

    test("reports detached HEAD separately from protected branches", () => {
        git(repo, "checkout", git(repo, "rev-parse", "HEAD"));
        const result = run("status");
        expect(result.exitCode, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout)).toMatchObject({
            current: null,
            detached: true,
            base: "main",
            protected: false,
        });
    });

    test("reports local and remote collisions and rejects invalid names", () => {
        git(repo, "branch", "feat/routing-scope");
        git(repo, "push", "origin", "feat/routing-scope");
        const suggestion = run("suggest", "--type", "feat", "--text", "routing scope");
        expect(suggestion.exitCode, suggestion.stderr).toBe(0);
        expect(JSON.parse(suggestion.stdout)).toEqual({
            name: "feat/routing-scope",
            local: true,
            remote: true,
        });

        const invalid = run("validate", "--name", "bad name");
        expect(invalid.exitCode).toBe(2);
        expect(JSON.parse(invalid.stdout)).toMatchObject({
            name: "bad name",
            valid: false,
        });
    });
});
