/**
 * @fileoverview 验证分支策略命令的模式接线和实时远端检查
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";

import {ensureProject, findProject, withParaxDb, withParaxDbReadOnly} from "../lib/db";
import {normalizeGitRemote} from "../lib/git-repo.ts";
import {slugCacheKey, writeProjectSettings} from "../lib/config/settings.ts";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";
import {
    lifecycleEnvironment,
    type LifecycleEnvironment,
} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-branch-guard.ts");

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
    const set = Bun.spawnSync([process.execPath, join(ROOT, "bin/parax-config.ts"), "set", "branch_naming_default", mode], {env});
    expect(set.exitCode, set.stderr.toString()).toBe(0);
}

/**
 * 查询测试仓库的分支配置行
 */
function stored() {
    return withParaxDbReadOnly(env.PARAX_STATE_ROOT!, (db) => db.query("SELECT * FROM parax_project_configs").get());
}

/**
 * 在指定目录运行分支命令
 * @param args 命令参数
 * @param cwd 调用目录
 * @param input 标准输入
 */
function invoke(args: string[], cwd: string, input = "") {
    const childEnv = {...process.env, ...env};
    delete childEnv.PARAX_PROJECT_SLUG;
    const result = Bun.spawnSync([process.execPath, CLI, ...args], {
        cwd, env: childEnv, stdin: Buffer.from(input), stdout: "pipe", stderr: "pipe",
    });
    return {exitCode: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString()};
}

/**
 * 读取夹具项目的分支策略
 * @param args 命令参数
 */
function run(...args: string[]) {
    return invoke([...args, "--project", repo, "--slug", "owner-repo"], repo);
}

/**
 * 通过标准输入更新项目分支设置
 * @param input 设置补丁
 */
function configure(input: unknown) {
    return invoke(["configure", "--project", repo, "--slug", "owner-repo"], repo, JSON.stringify(input));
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

describe("branch guard CLI", () => {
    test.each(["cold", "stale"])("reads the current project without updating a %s slug cache", (cacheState) => {
        const cwd = join(realpathSync(repo), "src");
        mkdirSync(cwd);
        const childEnv: NodeJS.ProcessEnv = {...process.env, ...env};
        delete childEnv.PARAX_PROJECT_SLUG;
        const options = {cwd, env: childEnv};
        const slug = `${basename(sandbox)}-origin`;
        writeProjectSettings(slug, {base_branch: "trunk"}, env);
        const cacheDir = join(env.PARAX_STATE_ROOT!, "slug-cache");
        const cacheFile = join(cacheDir, slugCacheKey(cwd));
        if (cacheState === "stale") {
            mkdirSync(cacheDir);
            writeFileSync(cacheFile, "src\n");
        }

        const status = Bun.spawnSync([process.execPath, CLI, "status"], options);
        expect(status.exitCode, status.stderr.toString()).toBe(0);
        expect(JSON.parse(status.stdout.toString())).toMatchObject({current: "main", base: "trunk"});
        for (const args of [["suggest", "--type", "fix", "--text", "retry"], ["validate", "--name", "fix/retry"]]) {
            const result = invoke(args, cwd);
            expect(result.exitCode, result.stderr).toBe(0);
        }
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

    test("derives the implicit slug and configure cache from the selected project", () => {
        const args = ["--project", repo];
        const patch = {base_branch: "selected"};
        const result = invoke(["configure", ...args], sandbox, JSON.stringify(patch));
        expect(result.exitCode, result.stderr).toBe(0);
        const slug = `${basename(sandbox)}-origin`;
        const root = env.PARAX_STATE_ROOT!;
        expect(JSON.parse(result.stdout)).toEqual({changed: true,
            path: join(root, "parax.db"), settings: {version: 1, ...patch}});
        expect(withParaxDbReadOnly(root, (db) => findProject(db, slug))).toMatchObject({
            git_remote: normalizeGitRemote(remote), local_path: realpathSync(repo),
        });
        expect(readFileSync(join(root, "slug-cache", slugCacheKey(repo)), "utf8")).toBe(slug);
        expect(existsSync(join(root, "slug-cache", slugCacheKey(sandbox)))).toBe(false);
        const status = invoke(["status", ...args], sandbox);
        expect(status.exitCode, status.stderr).toBe(0);
        expect(JSON.parse(status.stdout).base).toBe("selected");
    });

    test("uses the outer repository for both the slug and main path without remotes", () => {
        git(repo, "remote", "remove", "origin");
        const inner = join(repo, "vendor", "inner");
        git(repo, "init", "-q", inner);
        const result = invoke(["configure"], inner, '{"base_branch":"main"}');
        expect(result.exitCode, result.stderr).toBe(0);
        expect(withParaxDbReadOnly(env.PARAX_STATE_ROOT!, (db) => findProject(db, basename(repo)))).toMatchObject({
            git_remote: null, local_path: realpathSync(repo),
        });
    });

    test("only fills an existing project's path for its registered remote or mirror", () => {
        const root = env.PARAX_STATE_ROOT!;
        withParaxDb(root, (db) => ensureProject(db, {
            slug: "owner-repo", gitRemote: "https://primary.test/owner/repo", mirrorRemotes: ["https://mirror.test/team/repo"],
        }));
        git(repo, "remote", "set-url", "origin", "https://other.test/owner/repo.git");
        expect(configure({base_branch: "trunk"}).exitCode).toBe(0);
        expect(withParaxDbReadOnly(root, (db) => findProject(db, "owner-repo"))!.local_path).toBeNull();
        git(repo, "remote", "set-url", "origin", "git@MIRROR.test:team/repo.git");
        expect(configure({base_branch: "main"}).exitCode).toBe(0);
        expect(withParaxDbReadOnly(root, (db) => findProject(db, "owner-repo"))).toMatchObject({
            git_remote: "primary.test/owner/repo", local_path: realpathSync(repo),
        });
    });

    test.each(["external", "nested", "symlink", "worktrees-link"])("skips managed worktrees under a %s state root and registers the main path from an ordinary linked worktree", (layout) => {
        if (layout === "nested") {
            env.PARAX_STATE_ROOT = join(repo, ".parax");
        }
        const root = env.PARAX_STATE_ROOT!;
        if (layout === "symlink") {
            env.PARAX_STATE_ROOT = join(sandbox, "state-link");
            symlinkSync(root, env.PARAX_STATE_ROOT, "junction");
        }
        const projectDir = join(root, "projects", "owner-repo");
        const trees = join(projectDir, process.platform === "win32" ? "WORKTREES" : "worktrees");
        if (layout === "worktrees-link") {
            mkdirSync(projectDir, {recursive: true});
            const target = join(sandbox, "jobs");
            mkdirSync(target);
            symlinkSync(target, trees, "junction");
        }
        const managed = join(trees, "job");
        const linked = join(sandbox, "linked");
        for (const dir of [managed, linked]) {
            git(repo, "worktree", "add", "--detach", dir);
            const result = invoke(["configure", "--slug", "owner-repo"], dir, '{"base_branch":"main"}');
            expect(result.exitCode, result.stderr).toBe(0);
            const project = withParaxDbReadOnly(root, (db) => findProject(db, "owner-repo"));
            expect(project!.local_path).toBe(dir === managed ? null : realpathSync(repo));
        }
    });

    test("skips a managed checkout without an origin or explicit slug", () => {
        git(repo, "remote", "remove", "origin");
        const root = env.PARAX_STATE_ROOT!;
        const managed = join(root, "projects", "demo", "worktrees", "job");
        git(repo, "worktree", "add", "--detach", managed);
        const result = invoke(["configure"], managed, '{"base_branch":"main"}');
        expect(result.exitCode, result.stderr).toBe(0);
        expect(withParaxDbReadOnly(root, db => findProject(db, "job"))!.local_path).toBeNull();
    });

    test("reports a failed main worktree lookup before saving the first config", () => {
        const missing = join(sandbox, "missing-git-dir");
        env.GIT_DIR = missing;
        const result = configure({protected_branches: ["release/*"]});
        expect(result.stderr).toContain(missing);
        expect(result.exitCode).toBe(2);
        expect(result.stdout).toBe("");
        expect(stored()).toBeNull();
    });

    test("reports the Git error instead of detached HEAD outside a repository", () => {
        writeProjectSettings("owner-repo", {base_branch: "main"}, env);
        const result = invoke(["status", "--project", sandbox, "--slug", "owner-repo"], repo);
        const direct = Bun.spawnSync(["git", "branch", "--show-current"], {
            cwd: sandbox, env: {...process.env, ...env, PARAX_PROJECT_SLUG: undefined, GIT_TERMINAL_PROMPT: "0"},
        });
        expect(direct.exitCode).not.toBe(0);
        expect(result).toEqual({exitCode: direct.exitCode, stdout: "", stderr: direct.stderr.toString()});
    });

    test("uses local origin HEAD ahead of main when the remote is unavailable", () => {
        git(repo, "remote", "set-url", "origin", join(sandbox, "missing.git"));
        git(repo, "update-ref", "refs/remotes/origin/trunk", "HEAD");
        git(repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk");
        const result = run("status");
        expect(result.exitCode, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout)).toMatchObject({
            current: "main",
            detached: false,
            base: "trunk",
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

    test("fails closed when the default branch cannot be established", () => {
        git(repo, "switch", "-c", "trunk");
        git(repo, "branch", "-D", "main");
        git(repo, "update-ref", "-d", "refs/remotes/origin/main");
        git(repo, "update-ref", "-d", "refs/remotes/origin/HEAD");
        git(repo, "remote", "set-url", "origin", join(sandbox, "missing.git"));

        git(repo, "tag", "main");
        git(repo, "tag", "origin/master");
        const result = run("status");
        expect(result.exitCode).toBe(3);
        expect(JSON.parse(result.stdout)).toMatchObject({
            current: "trunk",
            detached: false,
            base: null,
            protected: null,
        });
    });

    test("reports known protections even when there is no base branch", () => {
        git(repo, "branch", "-m", "develop");
        git(repo, "remote", "remove", "origin");
        const empty = join(sandbox, "empty.git");
        git(sandbox, "init", "--bare", empty);
        git(repo, "remote", "add", "origin", empty);
        writeProjectSettings("owner-repo", {protected_branches: ["release/*"]}, env);
        for (const name of ["develop", "release/next"]) {
            if (name !== "develop") {
                git(repo, "switch", "-c", name);
            }
            const status = run("status");
            expect(status.exitCode).toBe(3);
            expect(JSON.parse(status.stdout)).toMatchObject({current: name, base: null, protected: true});
            const candidate = run("validate", "--name", name);
            expect(candidate.exitCode, candidate.stderr).toBe(0);
            expect(JSON.parse(candidate.stdout)).toMatchObject({name, local: true, remote: "absent", protected: true});
        }
    });

    test("rejects options belonging to another action before writing", () => {
        for (const args of [
            ["configure", "--name", "unused"], ["status", "--ticket", "ABC"],
            ["suggest", "--type", "fix", "--text", "retry", "--name", "unused"],
            ["validate", "--name", "topic", "--type", "fix"],
        ]) {
            const result = invoke([...args, "--slug", "owner-repo"], repo, '{"base_branch":"trunk"}');
            expect(result.exitCode).toBe(2);
            expect(result.stdout).toBe("");
            expect(result.stderr).toContain("invalid branch option");
        }
        expect(existsSync(join(env.PARAX_STATE_ROOT!, "parax.db"))).toBe(false);
    });

    test("requires a nonempty project patch and rejects blank stdin", () => {
        for (const [input, message] of [["{}", "at least one project setting"], [" \t\n", "one JSON object on stdin"]] as const) {
            const result = invoke(["configure", "--slug", "owner-repo"], repo, input);
            expect(result.exitCode).toBe(2);
            expect(result.stderr).toContain(message);
        }
        expect(existsSync(join(env.PARAX_STATE_ROOT!, "parax.db"))).toBe(false);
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
        const before = stored();
        const invalid = configure({unexpected: true});
        expect(invalid.exitCode).toBe(2);
        expect(invalid.stderr).toContain("configure input contains unknown field unexpected");
        expect(invalid.stdout).toBe("");
        expect(stored()).toEqual(before);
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

    test("fails closed when the project branch settings database is malformed", () => {
        const {path} = writeProjectSettings("owner-repo", {
            base_branch: "trunk",
        }, env);
        writeFileSync(path, "{broken");

        const result = run("status");
        expect(result.exitCode).toBe(2);
        expect(result.stdout).toBe("");
        expect(result.stderr).toContain("file is not a database");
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

    test("keeps local and remote Git state unchanged across repeated checks", () => {
        configureGlobalMode("smart");
        /**
         * 读取本地仓库和远端引用状态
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

    test("checks each distinct base once per patch and rejects corrupt stored bases", () => {
        const seed = configure({base_branch: "trunk"});
        expect(seed.exitCode, seed.stderr).toBe(0);
        const trace = join(sandbox, "base-check.trace");
        env.GIT_TRACE = trace;
        const protection = configure({protected_branches: ["release/*"]});
        expect(protection.exitCode, protection.stderr).toBe(0);
        const first = [...readFileSync(trace, "utf8").matchAll(/check-ref-format --branch (\S+)/g)];
        expect(first.map(match => match[1])).toEqual(["trunk"]);
        writeFileSync(trace, "");
        const base = configure({base_branch: "integration"});
        expect(base.exitCode, base.stderr).toBe(0);
        const checks = [...readFileSync(trace, "utf8").matchAll(/check-ref-format --branch (\S+)/g)];
        expect(checks.map((match) => match[1])).toEqual(["trunk", "integration"]);

        withParaxDb(env.PARAX_STATE_ROOT!, (db) => db.run("UPDATE parax_project_configs SET base_branch = 'bad name'"));
        const invalid = stored();
        const repair = configure({base_branch: "trunk"});
        expect(repair.exitCode).toBe(2);
        expect(repair.stderr).toContain("invalid base_branch");
        expect(stored()).toEqual(invalid);
    });

    test("rejects invalid literal base and candidate names even with a previous checkout", () => {
        git(repo, "switch", "-c", "topic");
        for (const name of ["bad name", "@{-1}"]) {
            const patch = configure({base_branch: name});
            expect(patch.exitCode).toBe(2);
            expect(patch.stderr).toContain("invalid base_branch");
            const result = run("validate", "--name", name);
            expect(result.exitCode).toBe(2);
            expect(JSON.parse(result.stdout)).toMatchObject({name, valid: false});
        }
    });
});
