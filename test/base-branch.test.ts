/**
 * @fileoverview 验证基线分支 CLI 的隔离黑盒探测顺序
 */
import {afterAll, describe, expect, test} from "bun:test";
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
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
 * 安装 gh 或 glab 命令替身并记录每次调用的参数
 * @param fixture 仓库夹具
 * @param name 命令名称
 * @param body shell 正文
 */
function fakeCommand(fixture: RepoFixture, name: "gh" | "glab", body: string): void {
    const bin = fixture.path.split(delimiter)[0]!;
    const file = join(bin, name);
    writeFileSync(file, `#!/bin/sh\nprintf '%s\\n' "$*" >> '${join(bin, `${name}.calls`)}'\n${body}\n`);
    chmodSync(file, 0o755);
}

/**
 * 读取命令替身每次被调用时的参数
 * @param fixture 仓库夹具
 * @param name 命令名称
 * @returns 按调用顺序排列的参数
 */
function calls(fixture: RepoFixture, name: "gh" | "glab"): string[] {
    const file = join(fixture.path.split(delimiter)[0]!, `${name}.calls`);
    return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : [];
}

/**
 * 执行基线分支 CLI
 * @param fixture 仓库夹具
 * @param args 基线探测命令的参数
 * @returns 退出码和输出
 */
function run(fixture: RepoFixture, ...args: string[]): {exitCode: number; stdout: string; stderr: string} {
    const result = Bun.spawnSync([BUN, SCRIPT, ...args], {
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
  "pr view") printf '%s\\n' main ;;
  "repo view") printf '%s\\n' trunk ;;
  "auth status") exit 0 ;;
  *) exit 1 ;;
esac`);
        fakeCommand(fx, "glab", "exit 1");

        expect(run(fx, "--fallback-base", "trunk")).toEqual({
            exitCode: 0,
            stdout: "PLATFORM: github\nBASE_BRANCH: main\n",
            stderr: "",
        });
        expect(calls(fx, "glab")).toEqual([]);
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
        git(fx.repo, "update-ref", "refs/remotes/origin/develop", "HEAD");
        git(fx.repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/develop");

        expect(run(fx)).toEqual({exitCode: 0, stdout: "PLATFORM: github\nBASE_BRANCH: trunk\n", stderr: ""});
    });

    test("reads only the top-level GitLab target despite the MR description and nested fields", () => {
        const fx = fixture("https://gitlab.example.test/group/project.git");
        const mr = {description: '"target_branch":"quoted"', source: {target_branch: "nested"}, target_branch: "stable"};
        fakeCommand(fx, "glab", `printf '%s' '${JSON.stringify(mr)}'`);

        expect(run(fx)).toEqual({exitCode: 0, stdout: "PLATFORM: gitlab\nBASE_BRANCH: stable\n", stderr: ""});
        expect(calls(fx, "glab")).toEqual(["mr view -F json"]);
    });

    test.each(['{"target_branch":"broken"', '{"target_branch":42}', "null"])("uses the top-level repository default for MR output %s", (mr) => {
        const fx = fixture("https://gitlab.example.test/group/project.git");
        fakeCommand(fx, "glab", `
case "$1" in
  mr) printf '%s' '${mr}' ;;
  repo) printf '%s' '{"parent":{"default_branch":"other"},"default_branch":"develop"}' ;;
esac`);

        expect(run(fx)).toEqual({exitCode: 0, stdout: "PLATFORM: gitlab\nBASE_BRANCH: develop\n", stderr: ""});
    });

    test("extracts a GitLab MR target from mixed output", () => {
        const fx = fixture("ssh://git@gitlab.example.test/group/project.git");
        fakeCommand(fx, "gh", "exit 1");
        fakeCommand(fx, "glab", `
case "$1 $2" in
  "mr view") printf '%s\\n' 'notice' '{"target_branch":"stable"}' ;;
  "repo view") printf '%s\\n' '{"default_branch":"develop"}' ;;
  "auth status") exit 0 ;;
  *) exit 1 ;;
esac`);

        expect(run(fx)).toEqual({exitCode: 0, stdout: "PLATFORM: gitlab\nBASE_BRANCH: stable\n", stderr: ""});
        expect(calls(fx, "gh")).toEqual([]);
    });

    test.each([
        ["github", "https://github.com/example/project.git", "gh", "glab"],
        ["gitlab", "ssh://git@gitlab.example.test/group/project.git", "glab", "gh"],
    ] as const)("keeps the detected %s platform and falls back to git when its own queries fail", (platform, remote, own, other) => {
        const fx = fixture(remote);
        fakeCommand(fx, own, "exit 1");
        fakeCommand(fx, other, "exit 1");
        git(fx.repo, "update-ref", "refs/remotes/origin/develop", "HEAD");
        git(fx.repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/develop");

        expect(run(fx)).toEqual({exitCode: 0, stdout: `PLATFORM: ${platform}\nBASE_BRANCH: develop\n`, stderr: ""});
        expect(calls(fx, other)).toEqual([]);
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

        expect(run(fx)).toEqual({exitCode: 0, stdout: "PLATFORM: gitlab\nBASE_BRANCH: develop\n", stderr: ""});
        expect(calls(fx, "gh")).toEqual(["auth status"]);
    });

    test("uses gh authentication for an unknown self-hosted URL", () => {
        const fx = fixture("ssh://git@code.example.test/group/project.git");
        fakeCommand(fx, "gh", `
case "$1 $2" in
  "auth status") exit 0 ;;
  "pr view") exit 1 ;;
  "repo view") printf '%s\\n' trunk ;;
  *) exit 1 ;;
esac`);
        fakeCommand(fx, "glab", "exit 1");

        expect(run(fx)).toEqual({exitCode: 0, stdout: "PLATFORM: github\nBASE_BRANCH: trunk\n", stderr: ""});
        expect(calls(fx, "glab")).toEqual([]);
    });

    test("uses the local origin HEAD when platform commands fail", () => {
        const fx = fixture();
        fakeCommand(fx, "gh", "exit 1");
        fakeCommand(fx, "glab", "exit 1");
        git(fx.repo, "update-ref", "refs/remotes/origin/trunk", "HEAD");
        git(fx.repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk");
        git(fx.repo, "update-ref", "refs/remotes/origin/main", "HEAD");
        git(fx.repo, "update-ref", "refs/remotes/origin/master", "HEAD");

        expect(run(fx)).toEqual({exitCode: 0, stdout: "PLATFORM: unknown\nBASE_BRANCH: trunk\n", stderr: ""});
        expect(calls(fx, "gh")).toEqual(["auth status"]);
        expect(calls(fx, "glab")).toEqual(["auth status"]);
    });

    test("prefers origin main over origin master without origin HEAD", () => {
        const fx = fixture();
        fakeCommand(fx, "gh", "exit 1");
        fakeCommand(fx, "glab", "exit 1");
        git(fx.repo, "update-ref", "refs/remotes/origin/main", "HEAD");
        git(fx.repo, "update-ref", "refs/remotes/origin/master", "HEAD");

        expect(run(fx, "--fallback-base", "trunk")).toEqual({exitCode: 0, stdout: "PLATFORM: unknown\nBASE_BRANCH: main\n", stderr: ""});
    });

    test("infers the baseline from origin master without origin HEAD", () => {
        const fx = fixture();
        fakeCommand(fx, "gh", "exit 1");
        fakeCommand(fx, "glab", "exit 1");
        git(fx.repo, "update-ref", "refs/remotes/origin/master", "HEAD");

        expect(run(fx)).toEqual({exitCode: 0, stdout: "PLATFORM: unknown\nBASE_BRANCH: master\n", stderr: ""});
    });

    test("ignores tags named like remote branches and marks only the fallback", () => {
        const fx = fixture();
        fakeCommand(fx, "gh", "exit 1");
        fakeCommand(fx, "glab", "exit 1");
        git(fx.repo, "tag", "origin/main");
        git(fx.repo, "tag", "origin/master");
        expect(run(fx, "--fallback-base", "trunk")).toEqual({
            exitCode: 0,
            stdout: "PLATFORM: unknown\nBASE_BRANCH: trunk\n",
            stderr: "BASE_SOURCE: fallback\n",
        });
        git(fx.repo, "update-ref", "refs/remotes/origin/main", "HEAD");
        expect(run(fx)).toEqual({
            exitCode: 0,
            stdout: "PLATFORM: unknown\nBASE_BRANCH: main\n",
            stderr: "",
        });
    });

    test.each([
        [[], "main"],
        [["--fallback-base", "trunk"], "trunk"],
    ] as const)("returns the final fallback for %j when every probe fails", (args, expected) => {
        const fx = fixture();
        fakeCommand(fx, "gh", "exit 1");
        fakeCommand(fx, "glab", "exit 1");

        expect(run(fx, ...args)).toEqual({
            exitCode: 0,
            stdout: `PLATFORM: unknown\nBASE_BRANCH: ${expected}\n`,
            stderr: "BASE_SOURCE: fallback\n",
        });
    });
});
