/**
 * @fileoverview 基线分支 CLI 的整链黑盒测试。git 仓库、HOME、gh/glab 都是临时夹具，
 * 不读取操作者登录态，也不触网。
 */
import {afterAll, describe, expect, test} from "bun:test";
import {chmodSync, mkdtempSync, mkdirSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter, join} from "node:path";
import {spawnSync} from "node:child_process";

const SCRIPT = join(import.meta.dir, "..", "bin", "parax-base-branch.ts");
const BUN = process.execPath;
const dirs: string[] = [];

interface RepoFixture {
    home: string;
    path: string;
    repo: string;
}

function tmp(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    dirs.push(dir);
    return dir;
}

function git(cwd: string, ...args: string[]): void {
    const result = spawnSync("git", args, {cwd, stdio: "pipe", timeout: 5000});
    if (result.status !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${result.stderr.toString()}`);
    }
}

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

function fakeCommand(fx: RepoFixture, name: "gh" | "glab", body: string): void {
    const file = join(fx.path.split(delimiter)[0]!, name);
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
}

function run(fx: RepoFixture): {exitCode: number; stdout: string; stderr: string} {
    const result = Bun.spawnSync([BUN, SCRIPT], {
        cwd: fx.repo,
        env: {HOME: fx.home, PATH: fx.path},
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
    test("GitHub origin 优先取当前 PR 的目标分支", () => {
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

    test("GitHub PR 缺失时退到仓库默认分支", () => {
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

    test("GitLab JSON 允许夹杂非 JSON 行并抽出 MR 目标分支", () => {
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

    test("未知自建 URL 可由 glab 登录态判 GitLab并取默认分支", () => {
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

    test("平台命令全失败时用 origin/HEAD 的本地符号引用", () => {
        const fx = fixture();
        fakeCommand(fx, "gh", "exit 1");
        fakeCommand(fx, "glab", "exit 1");
        git(fx.repo, "update-ref", "refs/remotes/origin/trunk", "HEAD");
        git(fx.repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk");

        expect(run(fx).stdout).toBe("PLATFORM: unknown\nBASE_BRANCH: trunk\n");
    });

    test("没有 origin/HEAD 时可从 origin/master 推断基线", () => {
        const fx = fixture();
        fakeCommand(fx, "gh", "exit 1");
        fakeCommand(fx, "glab", "exit 1");
        git(fx.repo, "update-ref", "refs/remotes/origin/master", "HEAD");

        expect(run(fx).stdout).toBe("PLATFORM: unknown\nBASE_BRANCH: master\n");
    });

    test("所有探测失败时仍输出 unknown/main 并正常退出", () => {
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
