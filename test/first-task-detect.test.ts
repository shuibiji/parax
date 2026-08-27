/**
 * @fileoverview 验证首次任务分类 CLI 的枚举和优先级
 */
import {afterAll, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

const SCRIPT = join(import.meta.dir, "..", "bin", "parax-first-task-detect.ts");
const dirs: string[] = [];

/**
 * 首次任务分类命令结果
 */
interface Result {
    exitCode: number;
    stdout: string;
    stderr: string;
}

/**
 * 创建并登记临时目录
 * @param prefix 临时目录前缀
 * @returns 临时目录路径
 */
function tmp(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    dirs.push(dir);
    return dir;
}

/**
 * 运行必须成功的 Git 命令
 * @param cwd 工作目录
 * @param args Git 参数
 */
function git(cwd: string, ...args: string[]): void {
    const result = spawnSync("git", args, {cwd, stdio: "pipe", timeout: 5000});
    if (result.status !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${result.stderr.toString()}`);
    }
}

/**
 * 创建空的隔离 Git 仓库
 * @param branch 初始分支名称
 * @returns 仓库路径
 */
function repo(branch = "main"): string {
    const dir = tmp("parax-first-task-");
    git(dir, "init", "-b", branch);
    git(dir, "config", "user.email", "test@parax.invalid");
    git(dir, "config", "user.name", "parax test");
    return dir;
}

/**
 * 写入并提交一个文件
 * @param dir 仓库路径
 * @param name 文件名
 * @param content 文件内容
 */
function commit(dir: string, name: string, content = name): void {
    writeFileSync(join(dir, name), content);
    git(dir, "add", name);
    git(dir, "commit", "-m", name);
}

/**
 * 运行首次任务分类命令
 * @param cwd 工作目录
 * @returns 命令结果
 */
function run(cwd: string): Result {
    const result = Bun.spawnSync([process.execPath, SCRIPT], {
        cwd,
        env: {HOME: tmp("parax-first-home-"), PATH: process.env.PATH ?? "/usr/bin:/bin"},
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

describe("parax-first-task-detect", () => {
    test("returns nongit without error outside a Git repository", () => {
        expect(run(tmp("parax-nongit-")))
            .toEqual({exitCode: 0, stdout: "nongit\n", stderr: ""});
    });

    test("prioritizes greenfield for a repository with no commits", () => {
        const dir = repo();
        writeFileSync(join(dir, "package.json"), "{}\n");
        expect(run(dir).stdout).toBe("greenfield\n");
    });

    test("prioritizes branch_ahead when a feature branch leads its local base", () => {
        const dir = repo();
        commit(dir, "README.md");
        git(dir, "checkout", "-b", "feature/test");
        commit(dir, "package.json", "{}\n");
        expect(run(dir)).toEqual({exitCode: 0, stdout: "branch_ahead\n", stderr: ""});
    });

    test("prioritizes dirty_default over a language marker", () => {
        const dir = repo();
        commit(dir, "README.md");
        writeFileSync(join(dir, "package.json"), "{}\n");
        expect(run(dir).stdout).toBe("dirty_default\n");
    });

    test("reads repository language markers when invoked from a subdirectory", () => {
        const dir = repo();
        commit(dir, "package.json", "{}\n");
        const nested = join(dir, "src", "nested");
        mkdirSync(nested, {recursive: true});
        expect(run(nested).stdout).toBe("code_node\n");
    });

    test("selects the first language marker in the defined order", () => {
        const cases: Array<[string, string]> = [
            ["pyproject.toml", "code_python"],
            ["Cargo.toml", "code_rust"],
            ["go.mod", "code_go"],
            ["Gemfile", "code_ruby"],
        ];
        for (const [marker, token] of cases) {
            const dir = repo();
            commit(dir, marker);
            expect(run(dir).stdout).toBe(`${token}\n`);
        }

        const ios = repo();
        mkdirSync(join(ios, "ios"));
        writeFileSync(join(ios, "ios", ".keep"), "");
        git(ios, "add", ".");
        git(ios, "commit", "-m", "ios");
        expect(run(ios).stdout).toBe("code_ios\n");
    });

    test("returns clean_default after five commits without a language marker", () => {
        const dir = repo();
        for (let index = 0; index < 5; index++) {
            commit(dir, `note-${index}`);
        }
        expect(run(dir).stdout).toBe("clean_default\n");
    });

    test("returns empty output and exits normally for a short unactionable history", () => {
        const dir = repo();
        commit(dir, "README.md");
        expect(run(dir)).toEqual({exitCode: 0, stdout: "", stderr: ""});
    });

    test("returns only a supported token or empty output", () => {
        const allowed = new Set([
            "", "greenfield", "code_node", "code_python", "code_rust", "code_go",
            "code_ruby", "code_ios", "branch_ahead", "dirty_default", "clean_default", "nongit",
        ]);
        const dir = repo();
        commit(dir, "README.md");
        expect(allowed.has(run(dir).stdout.trim())).toBe(true);
    });
});
