/**
 * @fileoverview codegraph CLI 的真实文件系统与 git 探测契约。mtime 显式设置，
 * 避免依赖机器时钟分辨率；每例使用临时 HOME 和仓库。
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

function repo(): string {
    const dir = tmp("parax-codegraph-");
    git(dir, "init", "-b", "main");
    git(dir, "config", "user.email", "test@parax.invalid");
    git(dir, "config", "user.name", "parax test");
    return dir;
}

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
    test("缺 .codegraph 目录时返回可解析 JSON 和 exit 1", () => {
        const result = run(repo());
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toBe("");
        expect(result.stdout).toMatchObject({available: false, dbExists: false, exitCode: 1});
        expect(result.stdout.reason).toContain(".codegraph/");
    });

    test("目录存在但 db 缺失时返回 exit 1", () => {
        const dir = repo();
        mkdirSync(join(dir, ".codegraph"));
        const result = run(dir);
        expect(result.exitCode).toBe(1);
        expect(result.stdout).toMatchObject({available: false, dbExists: false, exitCode: 1});
        expect(result.stdout.reason).toContain("codegraph.db");
    });

    test("db 新于源码时可用、不陈旧并列出 grammar", () => {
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

    test("源码新于 db 时 available 保持 true 但 exit 2", () => {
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

    test("非 git 目录有 db 时跳过新鲜度检查且 exit 0", () => {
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
