/**
 * @fileoverview 验证 Autoplan 恢复点由 TypeScript 原子捕获并严格读取
 */

import {captureRestore, readRestore} from "../lib/services/plan-restore";
import {seedPlan, projectRows, planBody} from "./helpers/artifact-handoff.ts";
import {afterEach, describe, expect, test} from "bun:test";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    utimesSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";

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
    directory: string;
    plan: string;
    env: Record<string, string>;
}

/**
 * 在隔离仓库执行 Git 命令
 * @param repo 仓库目录
 * @param env 夹具环境
 * @param args Git 参数
 */
function git(repo: string, env: Fixture["env"], ...args: string[]): void {
    const result = Bun.spawnSync(["git", ...args], {
        cwd: repo,
        env,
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
    const env: Fixture["env"] = {
        ...process.env,
        HOME: home,
        TMPDIR: root,
        PARAX_STATE_ROOT: join(home, ".parax"),
    };
    delete env.PARAX_PROJECT_SLUG;
    git(repo, env, "init", "-q", "-b", "main");
    git(repo, env, "config", "user.name", "autoplan fixture");
    git(repo, env, "config", "user.email", "autoplan@fixture.test");
    writeFileSync(join(repo, "README.md"), "fixture\n");
    git(repo, env, "add", "README.md");
    git(repo, env, "commit", "-qm", "fixture");
    const slugResult = Bun.spawnSync([process.execPath, join(ROOT, "bin", "parax-slug.ts")], {
        cwd: repo,
        env,
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(slugResult.exitCode, slugResult.stderr.toString()).toBe(0);
    const slug = slugResult.stdout.toString().trim();
    const directory = join(home, ".parax", "projects", slug);
    mkdirSync(directory, {recursive: true});
    const plan = seedPlan(directory, "tester--main-plan-20260829-010203.md", "# Plan: Preserve the saved requirement\n\n## Problem Statement\n\nKeep the saved requirement.\n");
    return {root, repo, directory, plan, env};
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
 * 查询当前项目的恢复点记录 ID
 * @param fx 隔离夹具
 * @returns 库内的恢复点 ID
 */
function restoreIds(fx: Fixture): string[] {
    return projectRows(fx.directory, "SELECT id FROM parax_plan_restores").map((row) => String(row.id));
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
            const capture = text.match(/^# PARAX_AUTOPLAN_RESTORE_CAPTURE_BEGIN$([\s\S]*?)^# PARAX_AUTOPLAN_RESTORE_CAPTURE_END$/m);
            expect(capture?.[1]?.trim()).toBe('bun "${PARAX_ROOT}/bin/parax-plan-restore.ts" capture "$PLAN_FILE" || exit $?');
            expect(text).toContain("immutable manual-recovery record");
        }
    });

    test("keeps restore points separate for identical plan keys in two projects", () => {
        const state = mkdtempSync(join(tmpdir(), "restore-projects-"));
        roots.push(state);
        const key = "tester--main-plan-20260829-010203.md";
        const first = seedPlan(join(state, "projects", "one"), key, "# Plan: First\n");
        const second = seedPlan(join(state, "projects", "two"), key, "# Plan: Second\n");
        const a = captureRestore(state, first, "main", "unknown");
        const b = captureRestore(state, second, "main", "unknown");
        expect(readRestore(state, "one", a, key).originalPlan).toBe("# Plan: First\n");
        expect(readRestore(state, "two", b, key).originalPlan).toBe("# Plan: Second\n");
        expect(() => readRestore(state, "one", b, key)).toThrow("PLAN: INVALID_RESTORE_POINT_PATH");
        expect(() => readRestore(state, "two", a, key)).toThrow("PLAN: INVALID_RESTORE_POINT_PATH");
    });

    test("captures canonical bytes without modifying the Plan", () => {
        const fx = fixture();
        const before = planBody(fx.directory, fx.plan);

        const captured = run(fx, "capture", fx.plan);

        expect(captured.status, captured.stderr).toBe(0);
        const path = captured.stdout.trim().match(/^RESTORE_FILE=(.+)$/)![1]!;
        expect(restoreIds(fx)).toEqual([path]);
        expect(projectRows(fx.directory, `SELECT r.original_plan, p.plan_key FROM parax_plan_restores r
            JOIN parax_plans p ON p.id = r.plan_id AND p.project_id = r.project_id WHERE r.id = ?`, path))
            .toEqual([{original_plan: before, plan_key: "tester--main-plan-20260829-010203.md"}]);
        expect(planBody(fx.directory, fx.plan)).toBe(before);
        const parsed = JSON.parse(run(fx, "read", path).stdout);
        expect(parsed).toMatchObject({
            restorePath: path,
            branch: "main",
            originalPlan: before,
        });
        expect(parsed.captured).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
        expect(parsed.commit).toMatch(/^[a-f0-9]{40}$/);
    });

    test("round-trips a Plan containing a restore example on a pipe-named branch", () => {
        const fx = fixture();
        git(fx.repo, fx.env, "checkout", "-qb", "topic|docs");
        const before = planBody(fx.directory, fx.plan) + [
            "", "```text", "# /autoplan Restore Point", "Captured: example", "",
            "## Re-run Instructions", '1. Copy "Original Plan State" below back to your plan file',
            "2. Invoke /autoplan", "", "## Original Plan State", "# Plan: Example", "```", "",
        ].join("\n");
        seedPlan(fx.directory, fx.plan, before);
        const capture = run(fx, "capture", fx.plan);
        expect(capture.status, capture.stderr).toBe(0);
        const path = capture.stdout.trim().match(/^RESTORE_FILE=(.+)$/)![1]!;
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
        const path = capture.stdout.trim().match(/^RESTORE_FILE=(.+)$/)![1]!;
        const state = fx.env.PARAX_STATE_ROOT!;
        chmodSync(state, 0o555);
        try {
            utimesSync(state, 1, 1);
            const read = run(fx, "read", path);
            expect(read.status, read.stderr).toBe(0);
            expect(JSON.parse(read.stdout).restorePath).toBe(path);
            expect(statSync(state).mtimeMs).toBe(1000);
        } finally {
            chmodSync(state, 0o700);
        }
    });

    test("concurrent captures allocate distinct immutable restore records", async () => {
        const fx = fixture();
        const original = planBody(fx.directory, fx.plan);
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
        const ids = await Promise.all(children.map(async (child) => {
            expect(await child.exited).toBe(0);
            expect(await new Response(child.stderr).text()).toBe("");
            const stdout = await new Response(child.stdout).text();
            return stdout.trim().match(/^RESTORE_FILE=(.+)$/)![1]!;
        }));
        const rows = projectRows(fx.directory, `SELECT r.id, r.original_plan FROM parax_plan_restores r
            JOIN parax_plans p ON p.id = r.plan_id AND p.project_id = r.project_id
            WHERE p.plan_key = ?`, basename(fx.plan));
        expect(rows).toHaveLength(3);
        expect(new Set(rows.map((row) => row.id)).size).toBe(3);
        expect(rows.map(row => row.id).sort()).toEqual(ids.sort());
        expect(planBody(fx.directory, fx.plan)).toBe(original);
        expect(rows.map((row) => row.original_plan)).toEqual([original, original, original]);
    });

    test("rejects a missing restore target without creating the database", () => {
        const fx = fixture();
        const state = join(fx.root, "cold");
        fx.env.PARAX_STATE_ROOT = state;
        const result = run(fx, "capture", fx.plan);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain("UNREADABLE_PLAN");
        expect(existsSync(join(state, "parax.db"))).toBe(false);
    });

    test("rejects malformed and noncanonical restore records", () => {
        const fx = fixture();
        const captured = run(fx, "capture", fx.plan);
        expect(captured.status, captured.stderr).toBe(0);
        const path = captured.stdout.trim().match(/^RESTORE_FILE=(.+)$/)![1]!;
        projectRows(fx.directory, "UPDATE parax_plan_restores SET original_plan = '' WHERE id = ?", path);

        const result = run(fx, "read", path);

        expect(result.status).toBe(1);
        expect(result.stderr).toContain("Plan artifact cannot be empty");
    });

    test("rejects a Plan outside the current SLUG directory", () => {
        const fx = fixture();
        const outside = join(fx.root, "tester--main-plan-20260829-010203.md");
        writeFileSync(outside, planBody(fx.directory, fx.plan));

        const result = run(fx, "capture", outside);

        expect(result.status).toBe(1);
        expect(result.stderr).toContain("PLAN: INVALID_PLAN_PATH");
        expect(restoreIds(fx)).toEqual([]);
    });
});
