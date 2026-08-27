/**
 * @fileoverview 验证基线分支 CLI 的隔离黑盒探测顺序
 */
import {afterAll, describe, expect, test} from "bun:test";
import {chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter, join} from "node:path";
import {spawnSync} from "node:child_process";

const SCRIPT = join(import.meta.dir, "..", "bin", "parax-base-branch.ts");
const BUN = process.execPath;
const dirs: string[] = [];

/**
 * 基线分支测试仓库
 */
interface RepoFixture {
    home: string;
    path: string;
    repo: string;
}

/**
 * 创建并登记临时目录
 * @param prefix 目录前缀
 * @returns 临时目录
 */
function tmp(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    dirs.push(dir);
    return dir;
}

/**
 * 执行测试仓库中的 Git 命令
 * @param cwd 仓库目录
 * @param args Git 参数
 */
function git(cwd: string, ...args: string[]): void {
    const result = spawnSync("git", args, {cwd, stdio: "pipe", timeout: 5000});
    if (result.status !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${result.stderr.toString()}`);
    }
}

/**
 * 创建隔离的 Git 仓库夹具
 * @param remote 可选远端地址
 * @returns 仓库夹具
 */
function fixture(remote?: string): RepoFixture {
    const root = tmp("parax-base-test-");
    const repo = join(root, "repo");
    const home = join(root, "home");
    const bin = join(root, "bin");
    mkdirSync(repo);
    mkdirSync(home);
    mkdirSync(bin);
    git(repo, "init", "-b", "main");
    git(repo, "config", "user.email", "test@parax.invalid");
    git(repo, "config", "user.name", "parax test");
    writeFileSync(join(repo, "README.md"), "fixture\n");
    git(repo, "add", "README.md");
    git(repo, "commit", "-m", "fixture");
    if (remote) {
        git(repo, "remote", "add", "origin", remote);
    }
    return {repo, home, path: `${bin}${delimiter}${process.env.PATH ?? "/usr/bin:/bin"}`};
}

/**
 * 安装 gh 或 glab 命令替身
 * @param fixture 仓库夹具
 * @param name 命令名称
 * @param body shell 正文
 */
function fakeCommand(fixture: RepoFixture, name: "gh" | "glab", body: string): void {
    const file = join(fixture.path.split(delimiter)[0]!, name);
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
}

/**
 * 执行基线分支 CLI
 * @param fixture 仓库夹具
 * @returns 退出码和输出
 */
function run(fixture: RepoFixture): {exitCode: number; stdout: string; stderr: string} {
    const result = Bun.spawnSync([BUN, SCRIPT], {
        cwd: fixture.repo,
        env: {HOME: fixture.home, PATH: fixture.path},
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        exitCode: result.exitCode,
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
    };
}

afterAll(() => {
    for (const dir of dirs) {
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("parax-base-branch", () => {
    test("prefers the current GitHub PR target branch", () => {
        const fx = fixture("git@github.com:example/project.git");
        fakeCommand(fx, "gh", `
case "$1 $2" in
  "pr view") printf '%s\\n' release ;;
  "auth status") exit 0 ;;
  *) exit 1 ;;
esac`);
        fakeCommand(fx, "glab", "exit 1");

        expect(run(fx)).toEqual({
            exitCode: 0,
            stdout: "PLATFORM: github\nBASE_BRANCH: release\n",
            stderr: "",
        });
    });

    test("falls back to the GitHub default branch without a PR", () => {
        const fx = fixture("https://github.com/example/project.git");
        fakeCommand(fx, "gh", `
case "$1 $2" in
  "pr view") exit 1 ;;
  "repo view") printf '%s\\n' trunk ;;
  *) exit 1 ;;
esac`);
        fakeCommand(fx, "glab", "exit 1");

        expect(run(fx).stdout).toBe("PLATFORM: github\nBASE_BRANCH: trunk\n");
    });

    test("extracts a GitLab MR target from mixed output", () => {
        const fx = fixture("ssh://git@gitlab.example.test/group/project.git");
        fakeCommand(fx, "gh", "exit 1");
        fakeCommand(fx, "glab", `
case "$1 $2" in
  "mr view") printf '%s\\n' 'notice' '{"target_branch":"stable"}' ;;
  "auth status") exit 0 ;;
  *) exit 1 ;;
esac`);

        expect(run(fx).stdout).toBe("PLATFORM: gitlab\nBASE_BRANCH: stable\n");
    });

    test("uses glab authentication for an unknown self-hosted URL", () => {
        const fx = fixture("ssh://git@code.example.test/group/project.git");
        fakeCommand(fx, "gh", "exit 1");
        fakeCommand(fx, "glab", `
case "$1 $2" in
  "auth status") exit 0 ;;
  "mr view") exit 1 ;;
  "repo view") printf '%s\\n' '{"default_branch":"develop"}' ;;
  *) exit 1 ;;
esac`);

        expect(run(fx).stdout).toBe("PLATFORM: gitlab\nBASE_BRANCH: develop\n");
    });

    test("uses the local origin HEAD when platform commands fail", () => {
        const fx = fixture();
        fakeCommand(fx, "gh", "exit 1");
        fakeCommand(fx, "glab", "exit 1");
        git(fx.repo, "update-ref", "refs/remotes/origin/trunk", "HEAD");
        git(fx.repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk");

        expect(run(fx).stdout).toBe("PLATFORM: unknown\nBASE_BRANCH: trunk\n");
    });

    test("infers the baseline from origin master without origin HEAD", () => {
        const fx = fixture();
        fakeCommand(fx, "gh", "exit 1");
        fakeCommand(fx, "glab", "exit 1");
        git(fx.repo, "update-ref", "refs/remotes/origin/master", "HEAD");

        expect(run(fx).stdout).toBe("PLATFORM: unknown\nBASE_BRANCH: master\n");
    });

    test("returns unknown and main when every probe fails", () => {
        const fx = fixture();
        fakeCommand(fx, "gh", "exit 1");
        fakeCommand(fx, "glab", "exit 1");

        expect(run(fx)).toEqual({
            exitCode: 0,
            stdout: "PLATFORM: unknown\nBASE_BRANCH: main\n",
            stderr: "",
        });
    });
});
