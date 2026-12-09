/**
 * @fileoverview 验证 Autoplan 恢复点由 TypeScript 原子捕获并严格读取
 */

import {afterEach, describe, expect, test} from "bun:test";
import {
    chmodSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    statSync,
    utimesSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-plan-restore.ts");
const TEMPLATE = join(ROOT, "skills", "autoplan", "SKILL.md.tmpl");
const GENERATED = join(ROOT, "skills", "autoplan", "SKILL.md");
const roots: string[] = [];

/**
 * 隔离的恢复点仓库
 */
interface Fixture {
    root: string;
    repo: string;
    home: string;
    directory: string;
    plan: string;
    env: Record<string, string>;
}

/**
 * 在隔离仓库执行 Git 命令
 * @param repo 仓库目录
 * @param args Git 参数
 */
function git(repo: string, ...args: string[]): void {
    const result = Bun.spawnSync(["git", ...args], {
        cwd: repo,
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
}

/**
 * 创建规范计划和 SLUG 目录
 * @returns 隔离夹具
 */
function fixture(): Fixture {
    const root = mkdtempSync(join(tmpdir(), "parax-autoplan-restore-"));
    roots.push(root);
    const repo = join(root, "repo");
    const home = join(root, "home");
    mkdirSync(repo);
    mkdirSync(home);
    git(repo, "init", "-q", "-b", "main");
    git(repo, "config", "user.name", "autoplan fixture");
    git(repo, "config", "user.email", "autoplan@fixture.test");
    writeFileSync(join(repo, "README.md"), "fixture\n");
    git(repo, "add", "README.md");
    git(repo, "commit", "-qm", "fixture");
    const env = {
        ...process.env,
        HOME: home,
        PARAX_STATE_ROOT: join(home, ".parax"),
    };
    const slug = Bun.spawnSync([process.execPath, join(ROOT, "bin", "parax-slug.ts")], {
        cwd: repo,
        env,
        stdout: "pipe",
        stderr: "pipe",
    }).stdout.toString().trim();
    const directory = join(home, ".parax", "projects", slug);
    mkdirSync(directory, {recursive: true});
    const plan = join(directory, "tester--main-plan-20260829-010203.md");
    writeFileSync(plan, "# Plan: Preserve the saved requirement\n\n## Problem Statement\n\nKeep the saved requirement.\n");
    return {root, repo, home, directory, plan, env};
}

/**
 * 执行恢复点 CLI
 * @param fx 隔离夹具
 * @param args CLI 参数
 * @returns 子进程结果
 */
function run(fx: Fixture, ...args: string[]): {status: number; stdout: string; stderr: string} {
    const result = Bun.spawnSync([process.execPath, CLI, ...args], {
        cwd: fx.repo,
        env: fx.env,
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        status: result.exitCode ?? -1,
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
    };
}

/**
 * 列出正式恢复点文件
 * @param fx 隔离夹具
 * @returns 排序后的文件名
 */
function restoreFiles(fx: Fixture): string[] {
    return readdirSync(fx.directory)
        .filter((name) => name.includes("-autoplan-restore-") && name.endsWith(".md"))
        .sort();
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("autoplan restore publication", () => {
    test("the template delegates capture to one TypeScript command", () => {
        const template = readFileSync(TEMPLATE, "utf8");
        const generated = readFileSync(GENERATED, "utf8");
        for (const text of [template, generated]) {
            expect(text).toContain('parax-plan-restore.ts" capture "$PLAN_FILE"');
            expect(text).toContain("immutable manual-recovery record");
            expect(text).not.toContain("restore_temp=");
            expect(text).not.toContain("printf '# /autoplan Restore Point");
            expect(text).not.toContain('cat -- "$PLAN_FILE"');
            expect(text).not.toContain('mv -- "$restore_temp"');
        }
    });

    test("captures canonical bytes without modifying the Plan", () => {
        const fx = fixture();
        const before = readFileSync(fx.plan, "utf8");

        const captured = run(fx, "capture", fx.plan);

        expect(captured.status, captured.stderr).toBe(0);
        const path = captured.stdout.trim().slice("RESTORE_FILE=".length);
        expect(path).toBe(join(fx.directory, restoreFiles(fx)[0]!));
        expect(path).toMatch(/main-autoplan-restore-\d{8}-\d{6}\.md$/);
        const bytes = readFileSync(path, "utf8");
        expect(bytes).toContain("# /autoplan Restore Point\nCaptured: ");
        expect(bytes).toContain("\n\n## Re-run Instructions\n");
        expect(bytes).toContain(`\n\n## Original Plan State\n${before}`);
        expect(bytes.endsWith("\n")).toBe(true);
        expect(bytes.endsWith("\n\n")).toBe(false);
        expect(readFileSync(fx.plan, "utf8")).toBe(before);
        const parsed = JSON.parse(run(fx, "read", path).stdout);
        expect(parsed).toMatchObject({
            restorePath: path,
            branch: "main",
            originalPlan: before,
        });
        expect(parsed.commit).toMatch(/^[a-f0-9]{40}$/);
    });

    test("round-trips a Plan containing a restore example on a pipe-named branch", () => {
        const fx = fixture();
        git(fx.repo, "checkout", "-qb", "topic|docs");
        const before = readFileSync(fx.plan, "utf8") + [
            "", "```text", "# /autoplan Restore Point", "Captured: example", "",
            "## Re-run Instructions", '1. Copy "Original Plan State" below back to your plan file',
            "2. Invoke /autoplan", "", "## Original Plan State", "# Plan: Example", "```", "",
        ].join("\n");
        writeFileSync(fx.plan, before);
        const capture = run(fx, "capture", fx.plan);
        expect(capture.status, capture.stderr).toBe(0);
        const path = capture.stdout.trim().slice("RESTORE_FILE=".length);
        const read = run(fx, "read", path);
        expect(read.status, read.stderr).toBe(0);
        expect(JSON.parse(read.stdout)).toMatchObject({branch: "topic|docs", originalPlan: before});
    });

    test("rejects a relative state root before capture or read", () => {
        const fx = fixture();
        fx.env.PARAX_STATE_ROOT = "relative";
        for (const action of ["capture", "read"]) {
            const result = run(fx, action, fx.plan);
            expect(result.status).toBe(1);
            expect(result.stderr).toContain("ParaX state root must be absolute");
        }
    });

    test("reads a restore point without changing its read-only directory", () => {
        const fx = fixture();
        const capture = run(fx, "capture", fx.plan);
        expect(capture.status, capture.stderr).toBe(0);
        const path = capture.stdout.trim().slice("RESTORE_FILE=".length);
        chmodSync(fx.directory, 0o555);
        try {
            utimesSync(fx.directory, 1, 1);
            const read = run(fx, "read", path);
            expect(read.status, read.stderr).toBe(0);
            expect(JSON.parse(read.stdout).restorePath).toBe(path);
            expect(statSync(fx.directory).mtimeMs).toBe(1000);
        } finally {
            chmodSync(fx.directory, 0o755);
        }
    });

    test("concurrent captures allocate distinct immutable restore files", async () => {
        const fx = fixture();
        const children = Array.from({length: 3}, () => Bun.spawn([
            process.execPath,
            CLI,
            "capture",
            fx.plan,
        ], {
            cwd: fx.repo,
            env: fx.env,
            stdout: "pipe",
            stderr: "pipe",
        }));
        const results = await Promise.all(children.map(async (child) => ({
            exitCode: await child.exited,
            stderr: await new Response(child.stderr).text(),
        })));

        expect(results).toEqual(Array.from({length: 3}, () => ({exitCode: 0, stderr: ""})));
        const files = restoreFiles(fx);
        expect(files).toHaveLength(3);
        expect(new Set(files).size).toBe(3);
        for (const file of files) {
            expect(run(fx, "read", join(fx.directory, file)).status).toBe(0);
        }
    });

    test("rejects malformed and noncanonical restore files", () => {
        const fx = fixture();
        const captured = run(fx, "capture", fx.plan);
        expect(captured.status, captured.stderr).toBe(0);
        const path = captured.stdout.trim().slice("RESTORE_FILE=".length);
        writeFileSync(path, readFileSync(path, "utf8").replace("## Re-run Instructions", "## Notes"));

        const result = run(fx, "read", path);

        expect(result.status).toBe(1);
        expect(result.stderr).toContain("fixed nodes are invalid");
    });

    test("rejects a Plan outside the current SLUG directory", () => {
        const fx = fixture();
        const outside = join(fx.root, "tester--main-plan-20260829-010203.md");
        writeFileSync(outside, readFileSync(fx.plan, "utf8"));

        const result = run(fx, "capture", outside);

        expect(result.status).toBe(1);
        expect(result.stderr).toContain("AUTOPLAN_RESTORE: INVALID_PLAN_PATH");
        expect(restoreFiles(fx)).toEqual([]);
    });
});
