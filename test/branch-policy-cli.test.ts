/**
 * @fileoverview 验证分支策略命令的模式接线和实时远端检查
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";

import {writeProjectSettings} from "../lib/project-settings.ts";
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
 * 写入隔离的全局分支命名模式
 * @param mode ask 或 smart
 */
function configureGlobalMode(mode: "ask" | "smart"): void {
    const stateRoot = env.PARAX_STATE_ROOT!;
    mkdirSync(stateRoot, {recursive: true});
    writeFileSync(
        join(stateRoot, "config.json"),
        `${JSON.stringify({branch_naming_default: mode})}\n`,
    );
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

/**
 * 通过标准输入更新项目分支设置
 * @param input 设置补丁
 * @returns 退出码和输出
 */
function configure(input: unknown): {
    exitCode: number;
    stdout: string;
    stderr: string;
} {
    const result = Bun.spawnSync([
        process.execPath,
        CLI,
        "configure",
        "--project",
        repo,
        "--slug",
        "owner-repo",
    ], {
        cwd: repo,
        env: {...process.env, ...env},
        stdin: Buffer.from(`${JSON.stringify(input)}\n`),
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
    test.each(["cold", "stale"])("reads the current project without updating a %s slug cache", (cacheState) => {
        const cwd = join(realpathSync(repo), "src");
        mkdirSync(cwd);
        const childEnv: NodeJS.ProcessEnv = {...process.env, ...env};
        delete childEnv.PARAX_PROJECT_SLUG;
        const options = {cwd, env: childEnv};
        const slug = `${basename(sandbox)}-origin`;
        writeProjectSettings(slug, {base_branch: "trunk"}, env);
        const cacheDir = join(env.PARAX_STATE_ROOT!, "slug-cache");
        const cacheFile = join(cacheDir, cwd.replace(/\//g, "_"));
        if (cacheState === "stale") {
            mkdirSync(cacheDir);
            writeFileSync(cacheFile, "src\n");
        }

        const status = Bun.spawnSync([process.execPath, CLI, "status"], options);
        expect(status.exitCode, status.stderr.toString()).toBe(0);
        expect(JSON.parse(status.stdout.toString())).toMatchObject({current: "main", base: "trunk"});
        if (cacheState === "stale") {
            expect(readFileSync(cacheFile, "utf8")).toBe("src\n");
        } else {
            expect(existsSync(cacheDir)).toBe(false);
        }

        const normal = Bun.spawnSync([process.execPath, join(ROOT, "bin", "parax-slug.ts")], options);
        expect(normal.exitCode, normal.stderr.toString()).toBe(0);
        expect(normal.stdout.toString()).toBe(slug);
        expect(readFileSync(cacheFile, "utf8")).toBe(slug);
    });

    test("uses origin HEAD and reports the complete protected set", () => {
        git(repo, "remote", "set-head", "origin", "main");
        const result = run("status");
        expect(result.exitCode, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout)).toMatchObject({
            current: "main",
            detached: false,
            base: "main",
            protected: true,
            protectedPatterns: [
                "main",
                "master",
                "develop",
                "developer",
                "uat",
                "test",
            ],
            naming: {mode: "ask"},
        });
    });

    /**
     * 验证本地远端头缺失时仍从真实远端保护默认分支
     */
    test("uses the live origin HEAD when the local symbolic ref is missing", () => {
        git(repo, "push", "origin", "main:refs/heads/trunk");
        git(remote, "symbolic-ref", "HEAD", "refs/heads/trunk");
        git(repo, "remote", "set-head", "origin", "main");
        git(repo, "remote", "set-head", "origin", "-d");

        const candidate = run("validate", "--name", "trunk");
        expect(candidate.exitCode, candidate.stderr).toBe(0);
        expect(JSON.parse(candidate.stdout)).toEqual({
            name: "trunk",
            valid: true,
            local: false,
            remote: "exists",
            protected: true,
        });
        git(repo, "switch", "-c", "trunk");

        const result = run("status");
        expect(result.exitCode, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout)).toMatchObject({
            current: "trunk",
            base: "trunk",
            protected: true,
        });
    });

    /**
     * 验证无法确定默认分支时按未知状态停止
     */
    test("fails closed when the default branch cannot be established", () => {
        git(repo, "switch", "-c", "trunk");
        git(repo, "branch", "-D", "main");
        git(repo, "update-ref", "-d", "refs/remotes/origin/main");
        git(repo, "update-ref", "-d", "refs/remotes/origin/HEAD");
        git(repo, "remote", "set-url", "origin", join(sandbox, "missing.git"));

        const result = run("status");
        expect(result.exitCode).toBe(3);
        expect(JSON.parse(result.stdout)).toMatchObject({
            current: "trunk",
            detached: false,
            base: null,
            protected: null,
        });
    });

    test("returns no suggestion in ask mode", () => {
        const result = run("suggest", "--type", "feat", "--text", "checkout flow");
        expect(result.exitCode, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout)).toEqual({
            mode: "ask",
            name: null,
        });
    });

    test("merges and clears project branch settings through the TypeScript writer", () => {
        const first = configure({
            branch_naming: {mode: "smart", pattern: "{ticket}-{slug}"},
            base_branch: "trunk",
            protected_branches: ["release/*"],
        });
        expect(first.exitCode, first.stderr).toBe(0);
        expect(JSON.parse(first.stdout)).toMatchObject({
            changed: true,
            settings: {
                version: 1,
                branch_naming: {mode: "smart", pattern: "{ticket}-{slug}"},
                base_branch: "trunk",
                protected_branches: ["release/*"],
            },
        });

        const cleared = configure({
            branch_naming: null,
            base_branch: null,
        });
        expect(cleared.exitCode, cleared.stderr).toBe(0);
        expect(JSON.parse(cleared.stdout)).toMatchObject({
            changed: true,
            settings: {
                version: 1,
                protected_branches: ["release/*"],
            },
        });
        expect(JSON.parse(cleared.stdout).settings).not.toHaveProperty("branch_naming");
        expect(JSON.parse(cleared.stdout).settings).not.toHaveProperty("base_branch");

        const reset = configure({protected_branches: null});
        expect(reset.exitCode, reset.stderr).toBe(0);
        expect(JSON.parse(reset.stdout).settings).toEqual({version: 1});
        const before = readFileSync(JSON.parse(reset.stdout).path, "utf8");
        const invalid = configure({unexpected: true});
        expect(invalid.exitCode).not.toBe(0);
        expect(invalid.stdout).toBe("");
        expect(readFileSync(JSON.parse(reset.stdout).path, "utf8")).toBe(before);
    });

    test("honors a configured smart pattern and all configured protections", () => {
        writeProjectSettings("owner-repo", {
            branch_naming: {
                mode: "smart",
                pattern: "{ticket}-{slug}",
            },
            base_branch: "trunk",
            protected_branches: ["release/*"],
        }, env);
        git(repo, "switch", "-c", "release/2.0");

        const status = run("status");
        expect(status.exitCode, status.stderr).toBe(0);
        expect(JSON.parse(status.stdout)).toMatchObject({
            current: "release/2.0",
            base: "trunk",
            protected: true,
            protectedPatterns: [
                "main",
                "master",
                "develop",
                "developer",
                "uat",
                "test",
                "release/*",
            ],
        });
        const suggestion = run(
            "suggest",
            "--type",
            "feat",
            "--text",
            "checkout flow",
            "--ticket",
            "PROJ-42",
        );
        expect(suggestion.exitCode, suggestion.stderr).toBe(0);
        expect(JSON.parse(suggestion.stdout)).toEqual({
            mode: "smart",
            name: "PROJ-42-checkout-flow",
            source: "configured",
            pattern: "{ticket}-{slug}",
            local: false,
            remote: "absent",
            protected: false,
        });
    });

    test("fails closed when the project branch settings artifact is malformed", () => {
        const {path} = writeProjectSettings("owner-repo", {
            base_branch: "trunk",
        }, env);
        writeFileSync(path, readFileSync(path, "utf8").trimEnd());

        const result = run("status");
        expect(result.exitCode).not.toBe(0);
        expect(result.stdout).toBe("");
        expect(result.stderr).toMatch(/project settings|final newline/i);
    });

    test("infers a convention from live remote branches without tracking refs", () => {
        configureGlobalMode("smart");
        writeProjectSettings("owner-repo", {protected_branches: ["feature/*"]}, env);
        git(repo, "push", "origin", "main:refs/heads/feature/login");
        git(repo, "push", "origin", "main:refs/heads/feature/checkout");
        git(repo, "update-ref", "-d", "refs/remotes/origin/feature/login");
        git(repo, "update-ref", "-d", "refs/remotes/origin/feature/checkout");

        const result = run("suggest", "--type", "feat", "--text", "checkout flow");
        expect(result.exitCode, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout)).toEqual({
            mode: "smart",
            name: "feature/checkout-flow",
            source: "project",
            pattern: "feature/{slug}",
            local: false,
            remote: "absent",
            protected: true,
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

    test("finds a live remote collision after the tracking ref is removed", () => {
        configureGlobalMode("smart");
        git(repo, "branch", "feat/checkout-flow");
        git(repo, "push", "origin", "feat/checkout-flow");
        git(repo, "update-ref", "-d", "refs/remotes/origin/feat/checkout-flow");
        git(repo, "branch", "-D", "feat/checkout-flow");

        const result = run("validate", "--name", "feat/checkout-flow");
        expect(result.exitCode, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout)).toEqual({
            name: "feat/checkout-flow",
            valid: true,
            local: false,
            remote: "exists",
            protected: false,
        });
    });

    test("blocks availability claims when the live remote query is unknown", () => {
        git(repo, "remote", "set-url", "origin", join(sandbox, "missing.git"));

        const result = run("validate", "--name", "feat/checkout-flow");
        expect(result.exitCode).toBe(3);
        expect(JSON.parse(result.stdout)).toEqual({
            name: "feat/checkout-flow",
            valid: true,
            local: false,
            remote: "unknown",
        });
    });

    /**
     * 验证重复探测和校验不会修改仓库或远端状态
     */
    test("keeps local and remote Git state unchanged across repeated checks", () => {
        configureGlobalMode("smart");
        /**
         * 捕获本地仓库和远端引用状态
         * @returns 当前 Git 状态快照
         */
        const snapshot = () => ({
            head: git(repo, "rev-parse", "HEAD"),
            branch: git(repo, "branch", "--show-current"),
            status: git(repo, "status", "--porcelain=v1", "--untracked-files=all"),
            refs: git(repo, "for-each-ref", "--format=%(refname):%(objectname)", "refs/heads", "refs/remotes"),
            config: git(repo, "config", "--local", "--list"),
            remoteRefs: git(remote, "for-each-ref", "--format=%(refname):%(objectname)", "refs/heads"),
        });
        const before = snapshot();

        for (let attempt = 0; attempt < 2; attempt++) {
            expect(run("status").exitCode).toBe(0);
            expect(run("suggest", "--type", "fix", "--text", "retry safety").exitCode).toBe(0);
            expect(run("validate", "--name", "fix/retry-safety").exitCode).toBe(0);
        }

        expect(snapshot()).toEqual(before);
    });

    test("rejects invalid exact names before they can be created", () => {
        const result = run("validate", "--name", "bad name");
        expect(result.exitCode).toBe(2);
        expect(JSON.parse(result.stdout)).toMatchObject({
            name: "bad name",
            valid: false,
        });
    });
});
