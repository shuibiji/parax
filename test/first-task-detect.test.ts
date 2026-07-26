/**
 * @fileoverview 第一任务分类 CLI 的隔离行为测试。每例使用临时 git 仓库和 HOME，
 * 覆盖枚举、优先级与无信号分支，不依赖当前工作树。
 */
import {afterAll, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

const SCRIPT = join(import.meta.dir, "..", "bin", "parax-first-task-detect.ts");
const dirs: string[] = [];

interface Result {
    exitCode: number;
    stdout: string;
    stderr: string;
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

function repo(branch = "main"): string {
    const dir = tmp("parax-first-task-");
    git(dir, "init", "-b", branch);
    git(dir, "config", "user.email", "test@parax.invalid");
    git(dir, "config", "user.name", "parax test");
    return dir;
}

function commit(dir: string, name: string, content = name): void {
    writeFileSync(join(dir, name), content);
    git(dir, "add", name);
    git(dir, "commit", "-m", name);
}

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
    test("非 git 目录输出 nongit 且不报错", () => {
        expect(run(tmp("parax-nongit-"))).toEqual({exitCode: 0, stdout: "nongit\n", stderr: ""});
    });

    test("零提交仓库优先输出 greenfield", () => {
        const dir = repo();
        writeFileSync(join(dir, "package.json"), "{}\n");
        expect(run(dir).stdout).toBe("greenfield\n");
    });

    test("特性分支领先本地基准时优先输出 branch_ahead", () => {
        const dir = repo();
        commit(dir, "README.md");
        git(dir, "checkout", "-b", "feature/test");
        commit(dir, "package.json", "{}\n");
        expect(run(dir)).toEqual({exitCode: 0, stdout: "branch_ahead\n", stderr: ""});
    });

    test("默认分支的未提交改动压过语言标记", () => {
        const dir = repo();
        commit(dir, "README.md");
        writeFileSync(join(dir, "package.json"), "{}\n");
        expect(run(dir).stdout).toBe("dirty_default\n");
    });

    test("从子目录运行仍读取仓库根的语言标记", () => {
        const dir = repo();
        commit(dir, "package.json", "{}\n");
        const nested = join(dir, "src", "nested");
        mkdirSync(nested, {recursive: true});
        expect(run(nested).stdout).toBe("code_node\n");
    });

    test("语言标记按既定顺序选择首个令牌", () => {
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

    test("至少五个提交且无语言标记时输出 clean_default", () => {
        const dir = repo();
        for (let i = 0; i < 5; i++) {
            commit(dir, `note-${i}`);
        }
        expect(run(dir).stdout).toBe("clean_default\n");
    });

    test("历史不足且无可行动信号时空输出并正常退出", () => {
        const dir = repo();
        commit(dir, "README.md");
        expect(run(dir)).toEqual({exitCode: 0, stdout: "", stderr: ""});
    });

    test("输出严格属于白名单或为空", () => {
        const allowed = new Set([
            "", "greenfield", "code_node", "code_python", "code_rust", "code_go",
            "code_ruby", "code_ios", "branch_ahead", "dirty_default", "clean_default", "nongit",
        ]);
        const dir = repo();
        commit(dir, "README.md");
        expect(allowed.has(run(dir).stdout.trim())).toBe(true);
    });
});
