/**
 * @fileoverview 验证 Codegraph CLI 的文件系统和 Git 探测合同
 */
import {afterAll, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

const SCRIPT = join(import.meta.dir, "..", "bin", "parax-codegraph.ts");
const dirs: string[] = [];

interface ProbeResult {
    exitCode: number;
    stdout: Record<string, unknown>;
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
 * 在指定目录运行 Git 命令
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
 * 创建最小 Git 仓库
 * @returns 仓库路径
 */
function repo(): string {
    const dir = tmp("parax-codegraph-");
    git(dir, "init", "-b", "main");
    git(dir, "config", "user.email", "test@parax.invalid");
    git(dir, "config", "user.name", "parax test");
    return dir;
}

/**
 * 运行生产 Codegraph 探针
 * @param root 被探测的项目根目录
 * @returns 探针结果
 */
function run(root: string): ProbeResult {
    const result = Bun.spawnSync([process.execPath, SCRIPT, root], {
        cwd: tmp("parax-codegraph-cwd-"),
        env: {HOME: tmp("parax-codegraph-home-"), PATH: process.env.PATH ?? "/usr/bin:/bin"},
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        exitCode: result.exitCode,
        stdout: JSON.parse(result.stdout.toString()) as Record<string, unknown>,
        stderr: result.stderr.toString(),
    };
}

/**
 * 创建带索引时间的 Git 仓库
 * @param sourceTime 源文件修改时间
 * @param dbTime 索引数据库修改时间
 * @returns 仓库路径
 */
function indexedRepo(sourceTime: Date, dbTime: Date): string {
    const dir = repo();
    writeFileSync(join(dir, "app.ts"), "export {};\n");
    git(dir, "add", "app.ts");
    git(dir, "commit", "-m", "source");
    mkdirSync(join(dir, ".codegraph"));
    writeFileSync(join(dir, ".codegraph", "codegraph.db"), "fixture");
    utimesSync(join(dir, "app.ts"), sourceTime, sourceTime);
    utimesSync(join(dir, ".codegraph", "codegraph.db"), dbTime, dbTime);
    return dir;
}

afterAll(() => {
    for (const dir of dirs) {
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("parax-codegraph", () => {
    test("returns parseable JSON and exit 1 when .codegraph is missing", () => {
        const result = run(repo());
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toBe("");
        expect(result.stdout).toMatchObject({available: false, dbExists: false, exitCode: 1});
        expect(result.stdout.reason).toContain(".codegraph/");
    });

    test("returns exit 1 when the directory exists without a database", () => {
        const dir = repo();
        mkdirSync(join(dir, ".codegraph"));
        const result = run(dir);
        expect(result.exitCode).toBe(1);
        expect(result.stdout).toMatchObject({available: false, dbExists: false, exitCode: 1});
        expect(result.stdout.reason).toContain("codegraph.db");
    });

    test("reports a newer database as available and lists grammars", () => {
        const dir = indexedRepo(new Date(1_700_000_000_000), new Date(1_700_000_010_000));
        writeFileSync(join(dir, ".codegraph", "tree-sitter-typescript.wasm"), "");
        writeFileSync(join(dir, ".codegraph", "tree-sitter-python.wasm"), "");
        writeFileSync(join(dir, ".codegraph", "notes.txt"), "ignore");
        const dbTime = new Date(1_700_000_010_000);
        for (const file of ["tree-sitter-typescript.wasm", "tree-sitter-python.wasm", "notes.txt"]) {
            utimesSync(join(dir, ".codegraph", file), new Date(1_700_000_000_000), new Date(1_700_000_000_000));
        }
        utimesSync(join(dir, ".codegraph", "codegraph.db"), dbTime, dbTime);

        const result = run(dir);
        expect(result).toEqual({
            exitCode: 0,
            stderr: "",
            stdout: {
                available: true,
                exitCode: 0,
                dbExists: true,
                stale: false,
                languages: ["python", "typescript"],
            },
        });
    });

    test("keeps available true but exits 2 when source is newer than the database", () => {
        const dir = indexedRepo(new Date(1_700_000_020_000), new Date(1_700_000_010_000));
        const result = run(dir);
        expect(result.exitCode).toBe(2);
        expect(result.stderr).toBe("");
        expect(result.stdout).toMatchObject({
            available: true,
            dbExists: true,
            stale: true,
            exitCode: 2,
        });
        expect(result.stdout.reason).toContain("working tree");
    });

    test("skips freshness checks and exits 0 for a non-Git directory with a database", () => {
        const dir = tmp("parax-codegraph-nongit-");
        mkdirSync(join(dir, ".codegraph"));
        writeFileSync(join(dir, ".codegraph", "codegraph.db"), "fixture");
        const result = run(dir);
        expect(result.exitCode).toBe(0);
        expect(result.stdout).toMatchObject({available: true, dbExists: true, exitCode: 0, languages: []});
        expect(result.stdout.stale).toBeUndefined();
        expect(result.stdout.reason).toContain("staleness check skipped");
    });
});
