#!/usr/bin/env bun
/**
 * @fileoverview 验证规划阶段任务 JSONL 的发布、严格读取和并发合同
 */

import {afterEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-phase-tasks.ts");
const PLAN_CLI = join(ROOT, "bin", "parax-plan-artifact.ts");
const roots: string[] = [];

/**
 * 隔离的阶段任务仓库
 */
interface Fixture {
    root: string;
    repo: string;
    home: string;
    stateRoot: string;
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
 * 创建规范 SLUG 产物目录和计划
 * @returns 隔离夹具
 */
function fixture(): Fixture {
    const root = mkdtempSync(join(tmpdir(), "parax-phase-tasks-"));
    roots.push(root);
    const repo = join(root, "repo");
    const home = join(root, "home");
    const stateRoot = join(home, ".parax");
    mkdirSync(repo);
    mkdirSync(home);
    git(repo, "init", "-q", "-b", "main");
    git(repo, "config", "user.name", "phase fixture");
    git(repo, "config", "user.email", "phase@fixture.test");
    writeFileSync(join(repo, "README.md"), "fixture\n");
    git(repo, "add", "README.md");
    git(repo, "commit", "-qm", "fixture");
    const env = {...process.env, HOME: home, PARAX_STATE_ROOT: stateRoot};
    const slug = Bun.spawnSync([process.execPath, join(ROOT, "bin", "parax-slug.ts")], {
        cwd: repo,
        env,
        stdout: "pipe",
        stderr: "pipe",
    }).stdout.toString().trim();
    const directory = join(stateRoot, "projects", slug);
    mkdirSync(directory, {recursive: true});
    const plan = join(directory, "tester-main-plan-20260829-010203.md");
    const created = {root, repo, home, stateRoot, directory, plan, env};
    writePlan(created, "plan-eng-review", [{
        priority: "P1",
        component: "storage",
        title: "Handle failed writes",
        finding: "Storage can fail",
        files: ["src/storage.ts"],
        verify: "bun test test/storage.test.ts",
    }]);
    return created;
}

/**
 * 将规范任务节点写入夹具计划
 * @param fx 隔离夹具
 * @param phase 任务来源阶段
 * @param tasks 任务语义值
 */
function writePlan(
    fx: Pick<Fixture, "plan">,
    phase: "plan-review" | "design-review" | "plan-eng-review",
    tasks: Array<{
        priority: "P1" | "P2" | "P3";
        component: string;
        title: string;
        finding: string;
        files: string[];
        verify: string;
    }>,
): void {
    const lines = ["# Plan", "", "## Problem Statement", "", "Build it."];
    lines.push("", "## Implementation Tasks", "");
    if (tasks.length === 0) {
        lines.push(`_No new tasks from ${phase}._`);
    } else {
        tasks.forEach((task, index) => {
            lines.push(
                `- [ ] **T${index + 1} (${task.priority})** — ${task.component} — ${task.title}`,
                `  - Surfaced by: ${phase} — ${task.finding}`,
                `  - Files: ${task.files.join(", ")}`,
                `  - Verify: ${task.verify}`,
            );
        });
    }
    writeFileSync(fx.plan, `${lines.join("\n")}\n`);
}

/**
 * 执行阶段任务 CLI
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
 * 执行计划产物 CLI
 * @param fx 隔离夹具
 * @param args CLI 参数
 * @returns 子进程结果
 */
function runPlan(fx: Fixture, ...args: string[]): {status: number; stdout: string; stderr: string} {
    const result = Bun.spawnSync([process.execPath, PLAN_CLI, ...args], {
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
 * 列出已发布阶段任务文件
 * @param fx 隔离夹具
 * @returns 排序后的文件名
 */
function taskFiles(fx: Fixture): string[] {
    return readdirSync(fx.directory)
        .filter((name) => /^tasks-.*\.jsonl$/.test(name))
        .sort();
}

/**
 * 创建完整计划暂存修订
 * @param fx 隔离夹具
 * @returns 暂存计划路径
 */
function stagePlan(fx: Fixture): string {
    const prepared = runPlan(fx, "revision-prepare", fx.plan);
    expect(prepared.status, prepared.stderr).toBe(0);
    return Object.fromEntries(prepared.stdout.trim().split("\n").map((line) => {
        const index = line.indexOf("=");
        return [line.slice(0, index), line.slice(index + 1)];
    }))["PLAN_TEMP"]!;
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("phase task artifact publication", () => {
    test("publishes canonical records derived from the strict durable Plan", () => {
        const fx = fixture();
        const result = run(fx, "publish", "plan-eng-review", fx.plan);

        expect(result.status, result.stderr).toBe(0);
        const files = taskFiles(fx);
        expect(files).toHaveLength(1);
        expect(files[0]).toMatch(/^tasks-plan-eng-review-\d{8}-\d{6}\.jsonl$/);
        const path = join(fx.directory, files[0]!);
        const bytes = readFileSync(path, "utf8");
        expect(bytes).not.toContain("\r");
        expect(bytes.endsWith("\n")).toBe(true);
        expect(bytes.endsWith("\n\n")).toBe(false);
        const lines = bytes.trimEnd().split("\n");
        expect(Object.keys(JSON.parse(lines[0]!))).toEqual([
            "kind", "phase", "plan", "run_id", "branch", "commit", "task_count",
        ]);
        expect(Object.keys(JSON.parse(lines[1]!))).toEqual([
            "kind", "phase", "plan", "run_id", "branch", "commit", "source_id",
            "priority", "component", "files", "title", "source_finding", "verify",
        ]);
        const parsed = JSON.parse(run(fx, "read", path).stdout);
        expect(parsed.metadata).toMatchObject({
            kind: "phase-complete",
            phase: "plan-eng-review",
            plan: "tester-main-plan-20260829-010203.md",
            task_count: 1,
        });
        expect(parsed.tasks[0]).toMatchObject({
            source_id: "T1",
            source_finding: "Storage can fail",
            files: ["src/storage.ts"],
        });
    });

    test("publishes one explicit zero-task record", () => {
        const fx = fixture();
        writePlan(fx, "plan-eng-review", []);

        const result = run(fx, "publish", "plan-eng-review", fx.plan);

        expect(result.status, result.stderr).toBe(0);
        const lines = readFileSync(join(fx.directory, taskFiles(fx)[0]!), "utf8")
            .trimEnd().split("\n");
        expect(lines).toHaveLength(1);
        expect(JSON.parse(lines[0]!)).toMatchObject({kind: "phase-complete", task_count: 0});
    });

    test("rejects invalid Plan identity and phase lineage without publishing", () => {
        const fx = fixture();
        const outside = join(fx.root, "tester-main-plan-20260829-010203.md");
        writeFileSync(outside, readFileSync(fx.plan, "utf8"));
        expect(run(fx, "publish", "plan-eng-review", outside).status).toBe(1);

        writePlan(fx, "plan-review", [{
            priority: "P1",
            component: "storage",
            title: "Handle failed writes",
            finding: "Storage can fail",
            files: ["src/storage.ts"],
            verify: "bun test",
        }]);
        const wrongPhase = run(fx, "publish", "plan-eng-review", fx.plan);
        expect(wrongPhase.status).toBe(1);
        expect(wrongPhase.stderr).toContain("must be surfaced by plan-eng-review");

        writeFileSync(fx.plan, "# Plan\n\n## Unknown\nBroken.\n");
        const malformed = run(fx, "publish", "plan-eng-review", fx.plan);
        expect(malformed.status).toBe(1);
        expect(malformed.stderr).toContain("unknown Plan section");
        expect(taskFiles(fx)).toEqual([]);
    });

    test("allocates unique files for concurrent ParaX publishers", async () => {
        const fx = fixture();
        const children = Array.from({length: 3}, () => Bun.spawn([
            process.execPath,
            CLI,
            "publish",
            "plan-eng-review",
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
        const files = taskFiles(fx);
        expect(files).toHaveLength(3);
        expect(new Set(files).size).toBe(3);
        for (const file of files) {
            expect(run(fx, "read", join(fx.directory, file)).status).toBe(0);
        }
    });
});

describe("phase task aggregation", () => {
    test("selects latest phase runs and deduplicates exact tasks by priority", () => {
        const fx = fixture();
        writePlan(fx, "plan-review", [{
            priority: "P2",
            component: "shared",
            title: "Implement shared behavior",
            finding: "Plan finding",
            files: ["src/shared.ts"],
            verify: "bun test",
        }]);
        expect(run(fx, "publish", "plan-review", fx.plan).status).toBe(0);
        writePlan(fx, "design-review", [{
            priority: "P1",
            component: "shared",
            title: "Implement shared behavior",
            finding: "Design finding",
            files: ["src/shared.ts"],
            verify: "bun test",
        }]);
        expect(run(fx, "publish", "design-review", fx.plan).status).toBe(0);
        writePlan(fx, "plan-eng-review", [{
            priority: "P2",
            component: "storage",
            title: "Handle failed writes",
            finding: "Engineering finding",
            files: ["src/storage.ts"],
            verify: "bun test",
        }]);
        expect(run(fx, "publish", "plan-eng-review", fx.plan).status).toBe(0);
        const staged = stagePlan(fx);

        const aggregate = run(fx, "aggregate-staged", fx.plan, staged);

        expect(aggregate.status, aggregate.stderr).toBe(0);
        expect(aggregate.stdout).toBe("PHASE_TASKS_AGGREGATED=tasks\n");
        const parsed = JSON.parse(runPlan(fx, "implementation-tasks-read", staged).stdout);
        expect(parsed.tasks).toHaveLength(2);
        expect(parsed.tasks[0]).toMatchObject({
            id: "T1",
            priority: "P1",
            component: "shared",
            surfacedBy: "design-review — Design finding",
        });
        expect(parsed.tasks[1]).toMatchObject({
            id: "T2",
            priority: "P2",
            component: "storage",
        });
    });

    test("a latest zero-task run supersedes older phase records without erasing a valid node", () => {
        const fx = fixture();
        const existing = readFileSync(fx.plan, "utf8");
        expect(run(fx, "publish", "plan-eng-review", fx.plan).status).toBe(0);
        writePlan(fx, "plan-eng-review", []);
        expect(run(fx, "publish", "plan-eng-review", fx.plan).status).toBe(0);
        const staged = stagePlan(fx);
        writeFileSync(staged, existing);

        const aggregate = run(fx, "aggregate-staged", fx.plan, staged);

        expect(aggregate.status, aggregate.stderr).toBe(0);
        expect(aggregate.stdout).toBe("PHASE_TASKS_AGGREGATED=empty\n");
        const parsed = JSON.parse(runPlan(fx, "implementation-tasks-read", staged).stdout);
        expect(parsed.tasks).toHaveLength(1);
        expect(parsed.tasks[0]).toMatchObject({
            component: "storage",
            title: "Handle failed writes",
        });
    });
});

describe("phase task artifact strict reads", () => {
    test("rejects reordered fields and blocks aggregation", () => {
        const fx = fixture();
        expect(run(fx, "publish", "plan-eng-review", fx.plan).status).toBe(0);
        const path = join(fx.directory, taskFiles(fx)[0]!);
        const rows = readFileSync(path, "utf8").trimEnd().split("\n").map((line) => JSON.parse(line));
        const metadata = rows[0];
        rows[0] = {
            phase: metadata.phase,
            kind: metadata.kind,
            plan: metadata.plan,
            run_id: metadata.run_id,
            branch: metadata.branch,
            commit: metadata.commit,
            task_count: metadata.task_count,
        };
        writeFileSync(path, `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`);

        const read = run(fx, "read", path);
        expect(read.status).toBe(1);
        expect(read.stderr).toContain("fields must appear exactly in this order");
        const staged = stagePlan(fx);
        const before = readFileSync(staged, "utf8");
        const aggregate = run(fx, "aggregate-staged", fx.plan, staged);
        expect(aggregate.status).toBe(1);
        expect(readFileSync(staged, "utf8")).toBe(before);
    });

    test("ignores an interrupted atomic temp but rejects other malformed candidates", () => {
        const fx = fixture();
        const staged = stagePlan(fx);
        const leftover = join(
            fx.directory,
            "tasks-plan-review-20260829-010203.jsonl.123.123e4567-e89b-12d3-a456-426614174000.tmp",
        );
        writeFileSync(leftover, "partial");
        expect(run(fx, "aggregate-staged", fx.plan, staged).status).toBe(0);
        expect(existsSync(leftover)).toBe(true);

        writeFileSync(join(fx.directory, "tasks-broken.jsonl"), "broken\n");
        const rejected = run(fx, "aggregate-staged", fx.plan, staged);
        expect(rejected.status).toBe(1);
        expect(rejected.stderr).toContain("invalid phase task candidate");
    });
});
