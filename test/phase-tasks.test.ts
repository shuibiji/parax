#!/usr/bin/env bun
/**
 * @fileoverview 验证规划阶段任务的发布、严格读取和并发合同
 */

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
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter, join} from "node:path";

import {genPhaseTasksPublish, genTasksSectionAggregate, genTasksSectionEmit} from "../scripts/resolvers/gen-tasks-section.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-phase-tasks.ts");
const PLAN_CLI = join(ROOT, "bin", "parax-plan.ts");
const roots: string[] = [];

/**
 * 隔离的阶段任务仓库
 */
interface Fixture {
    root: string;
    repo: string;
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
function git(repo: string, ...args: string[]): string {
    if (!roots.some((root) => repo === join(root, "repo")) || !existsSync(repo)) {
        throw new Error("Git fixture must use an existing isolated repository directory");
    }
    const result = Bun.spawnSync(["git", ...args], {
        cwd: repo,
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    return result.stdout.toString().trim();
}

/**
 * 创建规范 SLUG 产物目录和计划
 * @returns 隔离的测试环境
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
    const temp = join(root, "tmp");
    mkdirSync(temp);
    const env: Fixture["env"] = {...process.env, HOME: home, PARAX_STATE_ROOT: stateRoot, TMPDIR: temp};
    delete env.PARAX_PROJECT_SLUG;
    const slugResult = Bun.spawnSync([process.execPath, join(ROOT, "bin", "parax-slug.ts")], {
        cwd: repo,
        env,
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(slugResult.exitCode, slugResult.stderr.toString()).toBe(0);
    const slug = slugResult.stdout.toString().trim();
    const directory = join(stateRoot, "projects", slug);
    mkdirSync(directory, {recursive: true});
    const plan = `parax-plan://${slug}/tester--main-plan-20260829-010203.md`;
    const created = {root, repo, stateRoot, directory, plan, env};
    writePlan(created, "plan-eng-review", [{
        priority: "P1",
        component: "storage",
        title: "Handle failed writes",
        finding: "Storage can fail",
        effortHuman: "~2h",
        effortCc: "~45min",
        files: ["src/storage.ts"],
        verify: "bun test test/storage.test.ts",
    }]);
    return created;
}

/**
 * 将规范任务节点写入测试计划文件
 * @param fx 隔离的测试环境
 * @param phase 任务来源阶段
 * @param tasks 任务语义值
 */
function writePlan(
    fx: Pick<Fixture, "plan" | "directory">,
    phase: "plan-review" | "plan-design-review" | "plan-case-review" | "plan-eng-review",
    tasks: Array<{
        priority: "P1" | "P2" | "P3";
        component: string;
        title: string;
        finding: string;
        effortHuman: `~${number}${"min" | "h" | "d" | "w"}`;
        effortCc: `~${number}${"min" | "h" | "d" | "w"}`;
        files: string[];
        verify: string;
    }>,
): void {
    const lines = ["# Plan: Local storage", "", "## Problem Statement", "", "Build it."];
    lines.push("", "## Implementation Tasks", "");
    if (tasks.length === 0) {
        lines.push(`_No new tasks from ${phase}._`);
    } else {
        tasks.forEach((task, index) => {
            lines.push(
                `- [ ] **T${index + 1} (${task.priority})** — ${task.component} — ${task.title}`,
                `  - Surfaced by: ${phase} — ${task.finding}`,
                `  - Human effort: ${task.effortHuman}`,
                `  - Claude Code effort: ${task.effortCc}`,
                `  - Files: ${task.files.join(", ")}`,
                `  - Verify: ${task.verify}`,
            );
        });
    }
    const body = `${lines.join("\n")}\n`;
    if (fx.plan.startsWith("parax-plan://")) {
        seedPlan(fx.directory, fx.plan, body);
    } else {
        writeFileSync(fx.plan, body);
    }
}

/**
 * 执行阶段任务 CLI
 * @param fx 隔离的测试环境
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
 * @param fx 隔离的测试环境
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
 * 列出已发布阶段任务的批次号
 * @param fx 隔离的测试环境
 * @returns 排序后的批次号
 */
function taskRuns(fx: Fixture): string[] {
    return projectRows(fx.directory, "SELECT DISTINCT run_id FROM parax_phase_tasks ORDER BY run_id").map((row) => String(row.run_id));
}

/**
 * 创建完整计划暂存修订
 * @param fx 隔离的测试环境
 * @returns 暂存计划路径
 */
function stagePlan(fx: Fixture): string {
    const prepared = runPlan(fx, "prepare-revision", fx.plan);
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
        const result = run(fx, "publish", "plan-eng-review", fx.plan, fx.plan);

        expect(result.status, result.stderr).toBe(0);
        const files = taskRuns(fx);
        expect(files).toHaveLength(1);
        const path = files[0]!;
        expect(result.stdout.trim()).toBe(`PHASE_TASKS_PUBLISHED=${path}`);
        expect(statSync(join(fx.stateRoot, "parax.db")).mode & 0o777).toBe(0o600);
        expect(projectRows(fx.directory, "SELECT record_kind, task_order FROM parax_phase_tasks"))
            .toEqual([{record_kind: "task", task_order: 1}]);
        const parsed = JSON.parse(run(fx, "read", path).stdout);
        expect(parsed.path).toBe(path);
        expect(Object.keys(parsed.metadata).sort()).toEqual(["branch", "commit", "kind", "phase", "plan", "task_count"]);
        expect(Object.keys(parsed.tasks[0]).sort()).toEqual([
            "component", "effort_cc", "effort_human", "files", "kind", "priority", "source_finding", "title", "verify",
        ]);
        expect(parsed.metadata).toMatchObject({
            kind: "phase-complete",
            phase: "plan-eng-review",
            plan: "tester--main-plan-20260829-010203.md",
            branch: "main",
            task_count: 1,
        });
        expect(parsed.tasks[0]).toMatchObject({
            source_finding: "Storage can fail",
            files: ["src/storage.ts"],
            effort_human: "~2h",
            effort_cc: "~45min",
        });
    });

    test.each(["plan-review", "plan-design-review", "plan-case-review", "plan-eng-review"] as const)("publishes staged %s tasks under the selected durable Plan identity", (phase) => {
        const fx = fixture();
        const staged = stagePlan(fx);
        writePlan({...fx, plan: staged}, phase, [{
            priority: "P2",
            component: "product",
            title: "Clarify the requirement",
            finding: "Requirement needs evidence",
            effortHuman: "~15min",
            effortCc: "~15min",
            files: ["src/product.ts"],
            verify: "bun test test/product.test.ts",
        }]);

        const result = run(fx, "publish", phase, fx.plan, staged);

        expect(result.status, result.stderr).toBe(0);
        const runId = result.stdout.trim().match(/^PHASE_TASKS_PUBLISHED=(.+)$/)![1]!;
        expect(taskRuns(fx)).toEqual([runId]);
        const artifact = JSON.parse(run(fx, "read", runId).stdout);
        expect(artifact.path).toBe(runId);
        expect(artifact.metadata).toMatchObject({
            phase,
            plan: "tester--main-plan-20260829-010203.md",
            task_count: 1,
        });
        expect(artifact.tasks[0]).toMatchObject({
            title: "Clarify the requirement",
            source_finding: "Requirement needs evidence",
            effort_human: "~15min",
            effort_cc: "~15min",
        });
        expect(Object.keys(artifact.tasks[0]).sort()).toEqual([
            "component", "effort_cc", "effort_human", "files", "kind", "priority", "source_finding", "title", "verify",
        ]);
    });

    test("rejects a missing task target without creating the database", () => {
        const fx = fixture();
        const state = join(fx.root, "cold");
        fx.env.PARAX_STATE_ROOT = state;
        const result = run(fx, "publish", "plan-eng-review", fx.plan, fx.plan);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain("UNREADABLE_PLAN");
        expect(existsSync(join(state, "parax.db"))).toBe(false);
    });

    test("publishes the formal tasks current at the start of the write transaction", () => {
        const fx = fixture();
        const probe = join(fx.root, "revise-plan.ts");
        // 在首次申请项目写锁前提交另一份任务，固定两次读取之间的变更时机
        writeFileSync(probe, `import {Database} from "bun:sqlite";
const run = Database.prototype.run;
Database.prototype.run = function(sql, ...args) {
    if (sql === "BEGIN IMMEDIATE" && this.filename.endsWith("parax.db")) {
        Database.prototype.run = run;
        run.call(this, "UPDATE parax_plans SET implementation_tasks_json = json_set(implementation_tasks_json, '$[0].title', 'Revised task')");
    }
    return run.call(this, sql, ...args);
};`);
        const result = Bun.spawnSync([process.execPath, "--preload", probe, CLI, "publish", "plan-eng-review", fx.plan, fx.plan], {
            cwd: fx.repo, env: fx.env,
        });
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        expect(projectRows(fx.directory, "SELECT title FROM parax_phase_tasks")).toEqual([{title: "Revised task"}]);
    });

    test("publishes one explicit zero-task record", () => {
        const fx = fixture();
        writePlan(fx, "plan-eng-review", []);

        const result = run(fx, "publish", "plan-eng-review", fx.plan, fx.plan);

        expect(result.status, result.stderr).toBe(0);
        expect(projectRows(fx.directory, "SELECT record_kind, task_order FROM parax_phase_tasks WHERE run_id = ?", taskRuns(fx)[0]!))
            .toEqual([{record_kind: "empty-run", task_order: 0}]);
        expect(JSON.parse(run(fx, "read", taskRuns(fx)[0]!).stdout).metadata).toMatchObject({kind: "phase-complete", task_count: 0});
    });

    test.each([
        ["plan-review", "Confirm the requirement", "Requirement finding"],
        ["plan-design-review", "Preserve form values after failure", "Failed requests clear the form"],
        ["plan-eng-review", "Handle failed writes", "Engineering finding"],
    ] as const)("publishes %s from its task source and deduplicates exact retries", (phase, title, finding) => {
        const fx = fixture();
        seedPlan(fx.directory, fx.plan, [
            "# Plan: Local storage",
            "",
            "## Problem Statement",
            "",
            "Build it.",
            "",
            "## Implementation Tasks",
            "",
            "- [ ] **T1 (P1)** — product — Confirm the requirement",
            "  - Surfaced by: plan-review — Requirement finding",
            "  - Human effort: ~15min",
            "  - Claude Code effort: ~15min",
            "  - Files: src/product.ts",
            "  - Verify: bun test",
            "- [ ] **T2 (P1)** — storage — Handle failed writes",
            "  - Surfaced by: plan-eng-review — Engineering finding",
            "  - Human effort: ~2h",
            "  - Claude Code effort: ~45min",
            "  - Files: src/storage.ts",
            "  - Verify: bun test",
            "- [ ] **T3 (P1)** — checkout — Preserve form values after failure",
            "  - Surfaced by: plan-design-review — Failed requests clear the form",
            "  - Human effort: ~2h",
            "  - Claude Code effort: ~15min",
            "  - Files: src/checkout.ts, test/checkout.test.ts",
            "  - Verify: bun test test/checkout.test.ts",
            "",
        ].join("\n"));
        const first = run(fx, "publish", phase, fx.plan, fx.plan);
        expect(first.status, first.stderr).toBe(0);
        const repeated = run(fx, "publish", phase, fx.plan, fx.plan);
        expect(repeated.status, repeated.stderr).toBe(0);
        expect(repeated.stdout).toBe(first.stdout);
        const files = taskRuns(fx);
        expect(files).toHaveLength(1);
        const artifact = JSON.parse(run(fx, "read", files[0]!).stdout);
        expect(artifact.metadata.phase).toBe(phase);
        expect(artifact.metadata.task_count).toBe(1);
        expect(artifact.tasks).toMatchObject([{title, source_finding: finding}]);
        expect(artifact.tasks[0]).not.toHaveProperty("source_id");
    });

    test("scopes publication retries by Plan, phase, current commit, and branch", () => {
        const fx = fixture();
        const firstCommit = git(fx.repo, "rev-parse", "HEAD");
        const first = run(fx, "publish", "plan-eng-review", fx.plan, fx.plan);
        expect(first.status, first.stderr).toBe(0);
        const otherPlan = seedPlan(fx.directory, "other--main-plan-20260829-010203.md", planBody(fx.directory, fx.plan));
        const other = run(fx, "publish", "plan-eng-review", otherPlan, otherPlan);
        expect(other.status, other.stderr).toBe(0);
        const phase = run(fx, "publish", "plan-review", fx.plan, fx.plan);
        expect(phase.status, phase.stderr).toBe(0);
        const retry = run(fx, "publish", "plan-eng-review", fx.plan, fx.plan);
        expect(retry.status, retry.stderr).toBe(0);
        expect(retry.stdout).toBe(first.stdout);
        expect(taskRuns(fx)).toHaveLength(3);

        git(fx.repo, "commit", "--allow-empty", "-qm", "Next fixture commit");
        const nextCommit = git(fx.repo, "rev-parse", "HEAD");
        const changed = run(fx, "publish", "plan-eng-review", fx.plan, fx.plan);
        expect(changed.status, changed.stderr).toBe(0);
        expect(changed.stdout).not.toBe(first.stdout);
        const read = run(fx, "read", changed.stdout.trim().replace("PHASE_TASKS_PUBLISHED=", ""));
        expect(read.status, read.stderr).toBe(0);
        const firstRead = run(fx, "read", first.stdout.trim().replace("PHASE_TASKS_PUBLISHED=", ""));
        expect(firstRead.status, firstRead.stderr).toBe(0);
        expect(JSON.parse(firstRead.stdout).metadata.commit).toBe(firstCommit);
        expect(JSON.parse(read.stdout).metadata.commit).toBe(nextCommit);
        expect(JSON.parse(read.stdout).tasks).toEqual(JSON.parse(firstRead.stdout).tasks);
        const repeated = run(fx, "publish", "plan-eng-review", fx.plan, fx.plan);
        expect(repeated.status, repeated.stderr).toBe(0);
        expect(repeated.stdout).toBe(changed.stdout);
        expect(taskRuns(fx)).toHaveLength(4);

        git(fx.repo, "checkout", "-qb", "other");
        const branched = run(fx, "publish", "plan-eng-review", fx.plan, fx.plan);
        expect(branched.status, branched.stderr).toBe(0);
        expect(branched.stdout).not.toBe(changed.stdout);
        const branchedRead = run(fx, "read", branched.stdout.trim().replace("PHASE_TASKS_PUBLISHED=", ""));
        expect(JSON.parse(branchedRead.stdout).metadata.branch).toBe("other");
        expect(taskRuns(fx)).toHaveLength(5);
    });

    test("publishes a new artifact when only an effort value changes", () => {
        const fx = fixture();
        writePlan(fx, "plan-review", [{
            priority: "P1",
            component: "storage",
            title: "Handle failed writes",
            finding: "Storage can fail",
            effortHuman: "~2h",
            effortCc: "~45min",
            files: ["src/storage.ts"],
            verify: "bun test test/storage.test.ts",
        }]);
        const first = run(fx, "publish", "plan-review", fx.plan, fx.plan);
        expect(first.status, first.stderr).toBe(0);
        const repeated = run(fx, "publish", "plan-review", fx.plan, fx.plan);
        expect(repeated.status, repeated.stderr).toBe(0);
        expect(repeated.stdout).toBe(first.stdout);
        expect(taskRuns(fx)).toHaveLength(1);

        writePlan(fx, "plan-review", [{
            priority: "P1",
            component: "storage",
            title: "Handle failed writes",
            finding: "Storage can fail",
            effortHuman: "~2h",
            effortCc: "~2h",
            files: ["src/storage.ts"],
            verify: "bun test test/storage.test.ts",
        }]);
        const changed = run(fx, "publish", "plan-review", fx.plan, fx.plan);

        expect(changed.status, changed.stderr).toBe(0);
        expect(changed.stdout).not.toBe(first.stdout);
        expect(taskRuns(fx)).toHaveLength(2);
    });

    test("rejects invalid Plan identity and phase lineage without publishing", () => {
        const fx = fixture();
        const outside = join(fx.root, "tester--main-plan-20260829-010203.md");
        writeFileSync(outside, planBody(fx.directory, fx.plan));
        expect(run(fx, "publish", "plan-eng-review", outside, outside).status).toBe(1);

        writePlan(fx, "plan-review", [{
            priority: "P1",
            component: "storage",
            title: "Handle failed writes",
            finding: "Storage can fail",
            effortHuman: "~2h",
            effortCc: "~45min",
            files: ["src/storage.ts"],
            verify: "bun test",
        }]);
        seedPlan(fx.directory, fx.plan,
            planBody(fx.directory, fx.plan).replace(
                "plan-review — Storage can fail",
                "unknown-review — Storage can fail",
            ),
        );
        const wrongPhase = run(fx, "publish", "plan-eng-review", fx.plan, fx.plan);
        expect(wrongPhase.status).toBe(1);
        expect(wrongPhase.stderr).toContain("invalid planning review source");

        projectRows(fx.directory, "UPDATE parax_plans SET title = ''");
        const malformed = run(fx, "publish", "plan-eng-review", fx.plan, fx.plan);
        expect(malformed.status).toBe(1);
        expect(malformed.stderr).toContain("INVALID_PLAN_ARTIFACT:");
        expect(malformed.stderr).toContain("Plan title must be");
        expect(taskRuns(fx)).toEqual([]);
    });

    test("deduplicates concurrent publishers with the same phase identity and content", async () => {
        const fx = fixture();
        const children = Array.from({length: 3}, () => Bun.spawn([
            process.execPath,
            CLI,
            "publish",
            "plan-eng-review",
            fx.plan,
            fx.plan,
        ], {
            cwd: fx.repo,
            env: fx.env,
            stdout: "pipe",
            stderr: "pipe",
        }));
        const results = await Promise.all(children.map(async (child) => ({
            exitCode: await child.exited,
            stdout: await new Response(child.stdout).text(),
            stderr: await new Response(child.stderr).text(),
        })));

        const files = taskRuns(fx);
        expect(files).toHaveLength(1);
        expect(results).toEqual(Array.from({length: 3}, () => ({
            exitCode: 0, stdout: `PHASE_TASKS_PUBLISHED=${files[0]}\n`, stderr: "",
        })));
        expect(run(fx, "read", files[0]!).status).toBe(0);
    });
});

/**
 * 写入设计评审的闭合任务输入
 * @param fx 隔离的测试环境
 * @param value 闭合任务语义输入
 * @returns 受管任务输入路径
 */
function designTaskInput(fx: Fixture, value: unknown): string {
    const directory = join(fx.stateRoot, "tmp");
    mkdirSync(directory, {recursive: true});
    const path = join(directory, "implementation-tasks.design.json");
    writeFileSync(path, `${JSON.stringify(value)}\n`);
    return path;
}

// 设计评审确认的任务语义
const DESIGN_TASK = {
    checked: false,
    priority: "P1",
    component: "checkout",
    title: "Preserve form values after failure",
    surfacedBy: "plan-design-review — Failed requests clear the form",
    effortHuman: "~2h",
    effortCc: "~15min",
    files: ["src/checkout.ts", "test/checkout.test.ts"],
    verify: "bun test test/checkout.test.ts",
};

describe("standalone design Plan task publication", () => {
    test.each([true, false])("replaces staged tasks before publishing Plan and phase artifacts with existing tasks=%s", (hasTasks) => {
        const fx = fixture();
        if (!hasTasks) {
            seedPlan(fx.directory, fx.plan, "# Plan: Local storage\n\n## Problem Statement\n\nBuild it.\n");
        }
        const before = planBody(fx.directory, fx.plan);
        const staged = stagePlan(fx);
        const input = designTaskInput(fx, {tasks: [DESIGN_TASK], placeholder: null});
        const written = runPlan(fx, "replace-tasks", staged, input);
        expect(written.status, written.stderr).toBe(0);
        const revision = runPlan(fx, "read-revision", staged);
        expect(revision.status, revision.stderr).toBe(0);
        const snapshot = JSON.parse(revision.stdout);
        expect(snapshot.implementationTasks).toEqual({tasks: [{id: "T1", ...DESIGN_TASK}], placeholder: null});
        expect(planBody(fx.directory, fx.plan)).toBe(before);
        expect(taskRuns(fx)).toEqual([]);
        const published = runPlan(fx, "publish-revision", fx.plan, staged);
        expect(published.status, published.stderr).toBe(0);
        const planRead = runPlan(fx, "read-published", fx.plan);
        expect(planRead.status, planRead.stderr).toBe(0);
        expect(JSON.parse(planRead.stdout)).toEqual({...snapshot, planPath: fx.plan});
        const commit = git(fx.repo, "rev-parse", "HEAD");
        const result = run(fx, "publish", "plan-design-review", fx.plan, fx.plan);
        expect(result.status, result.stderr).toBe(0);
        const path = result.stdout.trim().replace("PHASE_TASKS_PUBLISHED=", "");
        const read = run(fx, "read", path);
        expect(read.status, read.stderr).toBe(0);
        const artifact = JSON.parse(read.stdout);
        expect(artifact.metadata).toMatchObject({
            phase: "plan-design-review",
            plan: "tester--main-plan-20260829-010203.md",
            task_count: 1,
        });
        expect(artifact.metadata.commit).toBe(commit);
        expect(artifact.tasks).toEqual([{
            kind: "task",
            priority: "P1",
            component: "checkout",
            files: DESIGN_TASK.files,
            effort_human: "~2h",
            effort_cc: "~15min",
            title: DESIGN_TASK.title,
            source_finding: "Failed requests clear the form",
            verify: DESIGN_TASK.verify,
        }]);
        const retry = run(fx, "publish", "plan-design-review", fx.plan, fx.plan);
        expect(retry.status, retry.stderr).toBe(0);
        expect(retry.stdout).toBe(result.stdout);
        expect(taskRuns(fx)).toHaveLength(1);
        expect(planBody(fx.directory, fx.plan)).toBe(snapshot.body);
        expect(existsSync(input)).toBe(true);
    });

    test("stores an empty-run at order zero and reads phase-complete with zero tasks for the design placeholder", () => {
        const fx = fixture();
        const staged = stagePlan(fx);
        const input = designTaskInput(fx, {
            tasks: [],
            placeholder: "No new tasks from plan-design-review.",
        });
        expect(runPlan(fx, "replace-tasks", staged, input).status).toBe(0);
        expect(runPlan(fx, "publish-revision", fx.plan, staged).status).toBe(0);
        const planRead = runPlan(fx, "read-published", fx.plan);
        expect(planRead.status, planRead.stderr).toBe(0);
        expect(JSON.parse(planRead.stdout).implementationTasks).toEqual({
            tasks: [], placeholder: "No new tasks from plan-design-review.",
        });
        const before = planBody(fx.directory, fx.plan);
        const result = run(fx, "publish", "plan-design-review", fx.plan, fx.plan);
        expect(result.status, result.stderr).toBe(0);
        const path = result.stdout.trim().replace("PHASE_TASKS_PUBLISHED=", "");
        expect(projectRows(fx.directory, "SELECT record_kind, task_order FROM parax_phase_tasks WHERE run_id = ?", path))
            .toEqual([{record_kind: "empty-run", task_order: 0}]);
        expect(JSON.parse(run(fx, "read", path).stdout).metadata).toMatchObject({kind: "phase-complete", task_count: 0});
        expect(planBody(fx.directory, fx.plan)).toBe(before);
    });

    const missingEffort = {...DESIGN_TASK} as Record<string, unknown>;
    delete missingEffort["effortCc"];
    const closed = "INVALID_IMPLEMENTATION_TASKS_INPUT: expected only";
    const fields = "INVALID_IMPLEMENTATION_TASKS_INPUT: row 1 has invalid fields";
    const placeholder = "Implementation Tasks requires tasks or one placeholder";
    test.each([
        [{tasks: [DESIGN_TASK], placeholder: null, extra: true}, closed],
        [{tasks: [missingEffort], placeholder: null}, closed],
        [{tasks: [{...DESIGN_TASK, extra: true}], placeholder: null}, closed],
        ...([
            [{priority: "P0"}, fields], [{effortHuman: "S"}, fields], [{effortCc: "~0h"}, fields],
            [{component: ""}, "Implementation Tasks row 1 component must be one non-empty line"],
            [{title: ""}, "Implementation Tasks row 1 title must be one non-empty line"],
            [{files: []}, "Implementation Tasks row 1 requires files"],
            [{verify: ""}, "Implementation Tasks row 1 verify must be one non-empty line"],
        ] as const).map(([change, error]) => [{tasks: [{...DESIGN_TASK, ...change}], placeholder: null}, error] as const),
        [{tasks: [], placeholder: null}, placeholder],
        [{tasks: [], placeholder: ""}, "Implementation Tasks placeholder must be one non-empty plain line"],
        [{tasks: [DESIGN_TASK], placeholder: "No new tasks from plan-design-review."}, placeholder],
    ] as const)("rejects invalid task input during staging: %j", (value, error) => {
        const fx = fixture();
        const before = planBody(fx.directory, fx.plan);
        const written = runPlan(fx, "replace-tasks", stagePlan(fx), designTaskInput(fx, value));
        expect(written.status).toBe(2);
        expect(written.stderr).toContain(error);
        expect(taskRuns(fx)).toEqual([]);
        expect(planBody(fx.directory, fx.plan)).toBe(before);
    });

    test.each([
        [{checked: true}, "Plan task T1 must be unchecked during phase publication"],
        [{surfacedBy: "unknown-review — Other finding"}, "Plan task has an invalid planning review source"],
        [{surfacedBy: "plan-design-review — "}, "Plan task has an invalid planning review source"],
    ] as const)("rejects staged task violations during publication: %j", (change, error) => {
        const fx = fixture();
        const before = planBody(fx.directory, fx.plan);
        const staged = stagePlan(fx);
        const input = designTaskInput(fx, {tasks: [{...DESIGN_TASK, ...change}], placeholder: null});
        const written = runPlan(fx, "replace-tasks", staged, input);
        expect(written.status, written.stderr).toBe(0);
        const result = run(fx, "publish", "plan-design-review", fx.plan, staged);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain(error);
        expect(taskRuns(fx)).toEqual([]);
        expect(planBody(fx.directory, fx.plan)).toBe(before);
    });

    test("requires a strict Plan task source rather than an independent JSON input", () => {
        const fx = fixture();
        const input = designTaskInput(fx, {tasks: [DESIGN_TASK], placeholder: null});
        const jsonSource = run(fx, "publish", "plan-design-review", fx.plan, input);
        expect(jsonSource.status).toBe(1);
        expect(jsonSource.stderr).toContain("INVALID_TASK_SOURCE_PATH");
        const staged = stagePlan(fx);
        const outside = join(fx.root, "outside-plan.md");
        writeFileSync(outside, readFileSync(staged));
        expect(run(fx, "publish", "plan-design-review", fx.plan, outside).status).not.toBe(0);
        rmSync(staged);
        symlinkSync(outside, staged);
        const linked = run(fx, "publish", "plan-design-review", fx.plan, staged);
        expect(linked.status).toBe(1);
        expect(linked.stderr).toContain("Plan must be a regular file");
        projectRows(fx.directory, "UPDATE parax_plans SET title = ''");
        const result = run(fx, "publish", "plan-design-review", fx.plan, fx.plan);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain("INVALID_PLAN_ARTIFACT:");
        expect(result.stderr).toContain("Plan title must be");
        expect(taskRuns(fx)).toEqual([]);
    });
});

describe("phase task aggregation", () => {
    test("updates a staged Plan without writing a temporary task input", () => {
        const fx = fixture();
        const staged = stagePlan(fx);
        const temp = join(fx.stateRoot, "tmp");
        chmodSync(temp, 0o555);
        try {
            const result = run(fx, "aggregate-staged", fx.plan, staged);
            expect(result.status, result.stderr).toBe(0);
            expect(result.stdout).toBe("PHASE_TASKS_AGGREGATED=empty\n");
            expect(readFileSync(staged, "utf8")).toContain("_No tasks emitted from any review phase for this Plan._");
        } finally {
            chmodSync(temp, 0o755);
        }
    });

    test("reports the Plan validation error without changing the invalid revision", () => {
        const fx = fixture();
        const staged = stagePlan(fx);
        writeFileSync(staged, "");
        const result = run(fx, "aggregate-staged", fx.plan, staged);
        expect(result.status).toBe(1);
        expect(result.stderr).toBe("phase-tasks: phase task aggregate could not update staged Plan: INVALID_PLAN_ARTIFACT: Plan artifact cannot be empty\n");
        expect(readFileSync(staged, "utf8")).toBe("");
    });

    test("filters current applicability without deleting history or changing default aggregation", () => {
        const fx = fixture();
        const phases = ["plan-review", "plan-design-review", "plan-case-review", "plan-eng-review"] as const;
        writePlan(fx, "plan-review", [{priority: "P2", component: "shared", title: "plan-review",
            finding: "Confirmed implementation work", effortHuman: "~1h", effortCc: "~15min",
            files: ["src/shared.ts"], verify: "bun test"}]);
        const published = run(fx, "publish", "plan-review", fx.plan, fx.plan);
        expect(published.status, published.stderr).toBe(0);
        projectRows(fx.directory, `INSERT INTO parax_phase_tasks
            (id, created_by, created_at, updated_by, updated_at, project_id, run_id, record_kind, task_order,
             phase, plan_id, branch, commit_sha, priority, component, files_json, effort_human, effort_cc, title, source_finding, verify)
            SELECT j.value, t.created_by, t.created_at, t.updated_by, t.updated_at, t.project_id, j.value,
                t.record_kind, t.task_order, j.value, t.plan_id, t.branch, t.commit_sha, t.priority, t.component, t.files_json,
                t.effort_human, t.effort_cc, j.value, t.source_finding, t.verify
            FROM parax_phase_tasks t, json_each(?) j WHERE t.phase = 'plan-review'`, JSON.stringify(phases.slice(1)));
        const history = projectRows(fx.directory, "SELECT * FROM parax_phase_tasks ORDER BY rowid");
        expect(history.map((row) => row.phase)).toEqual([...phases]);
        const staged = stagePlan(fx);
        const noUi = run(fx, "aggregate-staged", fx.plan, staged,
            "plan-review", "plan-case-review", "plan-eng-review");
        expect(noUi.status, noUi.stderr).toBe(0);
        expect(JSON.parse(runPlan(fx, "read-revision", staged).stdout).implementationTasks.tasks
            .map((task: {title: string}) => task.title)).toEqual(["plan-review", "plan-case-review", "plan-eng-review"]);
        const full = run(fx, "aggregate-staged", fx.plan, staged);
        expect(full.status, full.stderr).toBe(0);
        expect(JSON.parse(runPlan(fx, "read-revision", staged).stdout).implementationTasks.tasks
            .map((task: {title: string}) => task.title)).toEqual([...phases]);
        expect(projectRows(fx.directory, "SELECT * FROM parax_phase_tasks ORDER BY rowid")).toEqual(history);
    });

    test("requires every named phase before rewriting a staged Plan and accepts published empty runs", () => {
        const fx = fixture();
        const staged = stagePlan(fx);
        const before = readFileSync(staged, "utf8");
        expect(run(fx, "publish", "plan-review", fx.plan, fx.plan).status).toBe(0);
        const phases = ["plan-review", "plan-case-review"];
        const missing = run(fx, "aggregate-staged", fx.plan, staged, ...phases);
        expect(missing.status).toBe(1);
        expect(missing.stderr).toBe("phase-tasks: missing current phase batch for plan-case-review\n");
        expect(readFileSync(staged, "utf8")).toBe(before);

        expect(run(fx, "publish", "plan-case-review", fx.plan, fx.plan).status).toBe(0);
        const empty = run(fx, "aggregate-staged", fx.plan, staged, ...phases);
        expect(empty.status, empty.stderr).toBe(0);
        expect(empty.stdout).toBe("PHASE_TASKS_AGGREGATED=empty\n");
        expect(readFileSync(staged, "utf8")).toContain("_No tasks emitted from any review phase for this Plan._");
    });

    test("rejects an unknown applicability phase before changing the staged Plan", () => {
        const fx = fixture();
        const staged = stagePlan(fx);
        const before = readFileSync(staged, "utf8");
        const result = run(fx, "aggregate-staged", fx.plan, staged, "constructor");
        expect(result.status).not.toBe(0);
        expect(readFileSync(staged, "utf8")).toBe(before);
    });

    test("preserves plan-review effort values through aggregation", () => {
        const fx = fixture();
        writePlan(fx, "plan-review", [{
            priority: "P2",
            component: "product",
            title: "Clarify the requirement",
            finding: "Requirement needs evidence",
            effortHuman: "~45min",
            effortCc: "~15min",
            files: ["src/product.ts"],
            verify: "bun test test/product.test.ts",
        }]);
        expect(run(fx, "publish", "plan-review", fx.plan, fx.plan).status).toBe(0);
        const staged = stagePlan(fx);

        const aggregate = run(fx, "aggregate-staged", fx.plan, staged);

        expect(aggregate.status, aggregate.stderr).toBe(0);
        const revision = JSON.parse(runPlan(fx, "read-revision", staged).stdout);
        expect(revision.implementationTasks.tasks).toEqual([{
            id: "T1",
            checked: false,
            priority: "P2",
            component: "product",
            title: "Clarify the requirement",
            surfacedBy: "plan-review — Requirement needs evidence",
            effortHuman: "~45min",
            effortCc: "~15min",
            files: ["src/product.ts"],
            verify: "bun test test/product.test.ts",
        }]);
    });

    test("stops aggregation when the branch or recent commits cannot be read", () => {
        const fx = fixture();
        writePlan(fx, "plan-review", [{priority: "P2", component: "shared", title: "Read history",
            finding: "Confirmed implementation work", effortHuman: "~1h", effortCc: "~15min",
            files: ["src/shared.ts"], verify: "bun test"}]);
        expect(run(fx, "publish", "plan-review", fx.plan, fx.plan).status).toBe(0);
        const staged = stagePlan(fx);
        const before = readFileSync(staged, "utf8");
        const fakeBin = join(fx.root, "fake-git");
        mkdirSync(fakeBin);
        writeFileSync(
            join(fakeBin, "git"),
            `#!/bin/sh\nif [ "$1" = "$FAIL_GIT" ]; then\n    exit 128\nfi\nexec "${Bun.which("git")}" "$@"\n`,
            {mode: 0o755},
        );
        for (const subcommand of ["log", "branch"]) {
            const failing = {...fx, env: {...fx.env, PATH: `${fakeBin}${delimiter}${fx.env.PATH}`, FAIL_GIT: subcommand}};
            const result = run(failing, "aggregate-staged", fx.plan, staged);
            expect(result.status, subcommand).not.toBe(0);
            expect(result.stderr).toContain("PHASE_TASKS:");
            expect(readFileSync(staged, "utf8")).toBe(before);
        }
    });

    test("selects latest phase runs and deduplicates exact tasks by priority", () => {
        const fx = fixture();
        writePlan(fx, "plan-review", [{priority: "P1", component: "product", title: "Earlier requirement",
            finding: "Earlier finding", effortHuman: "~1h", effortCc: "~15min", files: ["src/product.ts"], verify: "bun test"}]);
        expect(run(fx, "publish", "plan-review", fx.plan, fx.plan).status).toBe(0);
        writePlan(fx, "plan-review", [{
            priority: "P2",
            component: "shared",
            title: "Implement shared behavior",
            finding: "Plan finding",
            effortHuman: "~45min",
            effortCc: "~15min",
            files: ["src/shared.ts"],
            verify: "bun test",
        }]);
        expect(run(fx, "publish", "plan-review", fx.plan, fx.plan).status).toBe(0);
        writePlan(fx, "plan-design-review", [{
            priority: "P1",
            component: "shared",
            title: "Implement shared behavior",
            finding: "Design finding",
            effortHuman: "~2h",
            effortCc: "~45min",
            files: ["src/shared.ts"],
            verify: "bun test",
        }]);
        expect(run(fx, "publish", "plan-design-review", fx.plan, fx.plan).status).toBe(0);
        writePlan(fx, "plan-eng-review", [{
            priority: "P2",
            component: "storage",
            title: "Handle failed writes",
            finding: "Engineering finding",
            effortHuman: "~2d",
            effortCc: "~2h",
            files: ["src/storage.ts"],
            verify: "bun test",
        }]);
        expect(run(fx, "publish", "plan-eng-review", fx.plan, fx.plan).status).toBe(0);
        const staged = stagePlan(fx);

        const aggregate = run(fx, "aggregate-staged", fx.plan, staged);

        expect(aggregate.status, aggregate.stderr).toBe(0);
        expect(aggregate.stdout).toBe("PHASE_TASKS_AGGREGATED=tasks\n");
        const revision = JSON.parse(runPlan(fx, "read-revision", staged).stdout);
        const parsed = revision.implementationTasks;
        expect(parsed.tasks).toHaveLength(2);
        expect(parsed.tasks[0]).toMatchObject({
            id: "T1",
            priority: "P1",
            component: "shared",
            surfacedBy: "plan-design-review — Design finding",
            effortHuman: "~2h",
            effortCc: "~45min",
        });
        expect(parsed.tasks[1]).toMatchObject({
            id: "T2",
            priority: "P2",
            component: "storage",
            effortHuman: "~2d",
            effortCc: "~2h",
        });
    });

    test("deduplicates by component, sorted files, and title, keeping the earlier phase at equal priority", () => {
        const fx = fixture();
        /**
         * 生成一条任务语义值
         * @param component 组件名
         * @param title 任务标题
         * @param files 任务涉及的文件
         * @param finding 来源发现
         * @returns 任务语义值
         */
        const task = (component: string, title: string, files: string[], finding: string) => ({
            priority: "P2" as const,
            component,
            title,
            finding,
            effortHuman: "~1h" as const,
            effortCc: "~15min" as const,
            files,
            verify: "bun test",
        });
        writePlan(fx, "plan-review", [task("shared", "Same task", ["src/b.ts", "src/a.ts"], "Requirement finding")]);
        expect(run(fx, "publish", "plan-review", fx.plan, fx.plan).status).toBe(0);
        writePlan(fx, "plan-design-review", [
            task("shared", "Same task", ["src/a.ts", "src/b.ts"], "Design finding"),
            task("other", "Same task", ["src/a.ts", "src/b.ts"], "Other component"),
            task("shared", "Same task", ["src/c.ts"], "Other files"),
            task("shared", "Different task", ["src/a.ts", "src/b.ts"], "Other title"),
        ]);
        expect(run(fx, "publish", "plan-design-review", fx.plan, fx.plan).status).toBe(0);
        const staged = stagePlan(fx);

        const aggregate = run(fx, "aggregate-staged", fx.plan, staged);

        expect(aggregate.status, aggregate.stderr).toBe(0);
        const tasks = JSON.parse(runPlan(fx, "read-revision", staged).stdout).implementationTasks.tasks as Array<{surfacedBy: string}>;
        expect(tasks.map((item) => item.surfacedBy).sort()).toEqual([
            "plan-design-review — Other component",
            "plan-design-review — Other files",
            "plan-design-review — Other title",
            "plan-review — Requirement finding",
        ]);
    });

    test("aggregation leaves out other branches, other Plans, and commits outside the last five", () => {
        const fx = fixture();
        /**
         * 生成只含一条任务的任务节点值
         * @param title 任务标题
         * @returns 任务语义值
         */
        const task = (title: string) => [{
            priority: "P2" as const,
            component: "scope",
            title,
            finding: `${title} finding`,
            effortHuman: "~1h" as const,
            effortCc: "~15min" as const,
            files: [`src/${title.toLowerCase().replaceAll(" ", "-")}.ts`],
            verify: "bun test",
        }];
        writePlan(fx, "plan-case-review", task("Old commit task"));
        expect(run(fx, "publish", "plan-case-review", fx.plan, fx.plan).status).toBe(0);
        for (let index = 0; index < 5; index++) {
            git(fx.repo, "commit", "--allow-empty", "-qm", `window ${index}`);
        }
        writePlan(fx, "plan-review", task("Branch task"));
        expect(run(fx, "publish", "plan-review", fx.plan, fx.plan).status).toBe(0);
        git(fx.repo, "checkout", "-qb", "other");
        writePlan(fx, "plan-design-review", task("Other branch task"));
        expect(run(fx, "publish", "plan-design-review", fx.plan, fx.plan).status).toBe(0);
        git(fx.repo, "checkout", "-q", "main");
        const otherPlan = fx.plan.replace("0829", "0830");
        writePlan({...fx, plan: otherPlan}, "plan-eng-review", task("Other plan task"));
        expect(run(fx, "publish", "plan-eng-review", otherPlan, otherPlan).status).toBe(0);
        const staged = stagePlan(fx);

        const before = readFileSync(staged, "utf8");
        for (const phase of ["plan-case-review", "plan-design-review", "plan-eng-review"]) {
            const result = run(fx, "aggregate-staged", fx.plan, staged, "plan-review", phase);
            expect(result.status).toBe(1);
            expect(result.stderr).toBe(`phase-tasks: missing current phase batch for ${phase}\n`);
            expect(readFileSync(staged, "utf8")).toBe(before);
        }
        const aggregate = run(fx, "aggregate-staged", fx.plan, staged);

        expect(aggregate.status, aggregate.stderr).toBe(0);
        const titles = JSON.parse(runPlan(fx, "read-revision", staged).stdout)
            .implementationTasks.tasks.map((item: {title: string}) => item.title);
        expect(titles).toEqual(["Branch task"]);
    });

    test("a latest zero-task run supersedes older phase records and clears the stale node", () => {
        const fx = fixture();
        expect(run(fx, "publish", "plan-eng-review", fx.plan, fx.plan).status).toBe(0);
        writePlan(fx, "plan-eng-review", []);
        expect(run(fx, "publish", "plan-eng-review", fx.plan, fx.plan).status).toBe(0);
        const staged = stagePlan(fx);

        const aggregate = run(fx, "aggregate-staged", fx.plan, staged);

        expect(aggregate.status, aggregate.stderr).toBe(0);
        expect(aggregate.stdout).toBe("PHASE_TASKS_AGGREGATED=empty\n");
        const revision = JSON.parse(runPlan(fx, "read-revision", staged).stdout);
        expect(revision.implementationTasks.tasks).toEqual([]);
        expect(revision.implementationTasks.placeholder).toBe(
            "No tasks emitted from any review phase for this Plan.",
        );
    });
});

describe("phase task artifact strict reads", () => {
    test("rejects a gap in task order and blocks aggregation", () => {
        const fx = fixture();
        expect(run(fx, "publish", "plan-eng-review", fx.plan, fx.plan).status).toBe(0);
        const path = taskRuns(fx)[0]!;
        projectRows(fx.directory, "UPDATE parax_phase_tasks SET task_order = 2");
        const read = run(fx, "read", path);
        expect(read.status).toBe(1);
        expect(read.stderr).toContain("Phase task order must be sequential");
        const staged = stagePlan(fx);
        const before = readFileSync(staged, "utf8");
        const aggregate = run(fx, "aggregate-staged", fx.plan, staged);
        expect(aggregate.status).toBe(1);
        expect(readFileSync(staged, "utf8")).toBe(before);
    });

    test("rejects invalid effort values in persisted task records", () => {
        const fx = fixture();
        writePlan(fx, "plan-review", [{
            priority: "P1",
            component: "storage",
            title: "Handle failed writes",
            finding: "Storage can fail",
            effortHuman: "~2h",
            effortCc: "~45min",
            files: ["src/storage.ts"],
            verify: "bun test test/storage.test.ts",
        }]);
        expect(run(fx, "publish", "plan-review", fx.plan, fx.plan).status).toBe(0);
        const path = taskRuns(fx)[0]!;
        projectRows(fx.directory, "UPDATE parax_phase_tasks SET effort_human = '~0h'");
        const read = run(fx, "read", path);
        expect(read.status).toBe(1);
        expect(read.stderr).toContain(
            "effort_human must match ~<positive integer><min|h|d|w>",
        );
    });

    test("enforces run order uniqueness and the empty-run constraint", () => {
        const fx = fixture();
        expect(run(fx, "publish", "plan-eng-review", fx.plan, fx.plan).status).toBe(0);
        expect(() => projectRows(fx.directory, "UPDATE parax_phase_tasks SET task_order = 0")).toThrow("CHECK");
        expect(() => projectRows(fx.directory, "UPDATE parax_phase_tasks SET record_kind = 'empty-run'")).toThrow("CHECK");
        expect(run(fx, "publish", "plan-review", fx.plan, fx.plan).status).toBe(0);
        expect(() => projectRows(fx.directory, `UPDATE parax_phase_tasks SET record_kind = 'task', task_order = 1,
            run_id = (SELECT run_id FROM parax_phase_tasks WHERE record_kind = 'task') WHERE task_order = 0`)).toThrow("UNIQUE");
        expect(taskRuns(fx)).toHaveLength(2);
    });

    test("rejects a different Plan's revision without changing either revision", () => {
        const fx = fixture();
        const other = {...fx, plan: fx.plan.replace("010203", "010204")};
        writePlan(other, "plan-review", []);
        const first = stagePlan(fx);
        const second = stagePlan(other);
        const before = [first, second].map((path) => readFileSync(path, "utf8"));
        expect(run(fx, "aggregate-staged", fx.plan, second).status).toBe(1);
        expect([first, second].map((path) => readFileSync(path, "utf8"))).toEqual(before);
    });

    test("rejects a relative state root without creating it in the repository", () => {
        const fx = fixture();
        fx.env.PARAX_STATE_ROOT = "rel-state";
        const result = run(fx, "publish", "plan-eng-review", fx.plan, fx.plan);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain("state root must be absolute");
        expect(existsSync(join(fx.repo, "rel-state"))).toBe(false);
    });

    test("reads a published artifact in a read-only directory", () => {
        const fx = fixture();
        expect(run(fx, "publish", "plan-eng-review", fx.plan, fx.plan).status).toBe(0);
        const path = taskRuns(fx)[0]!;
        chmodSync(fx.stateRoot, 0o555);
        try {
            const read = run(fx, "read", path);
            expect(read.status, read.stderr).toBe(0);
            expect(JSON.parse(read.stdout).tasks[0].title).toBe("Handle failed writes");
        } finally {
            chmodSync(fx.stateRoot, 0o755);
        }
    });
});

describe("emitted phase aggregation commands", () => {
    test.each([
        ["unchanged tasks", ["Keep email login", "Keep email login"]],
        ["reverted tasks", ["Keep email login", "Use passkey login", "Keep email login", "Keep email login"]],
        ["reverted empty tasks", [null, "Use passkey login", null, null]],
    ] as const)("previews %s without publishing", (_scenario, titles) => {
        const fx = fixture();
        const staged = stagePlan(fx);
        const original = planBody(fx.directory, fx.plan);
        const inputs: Record<string, string> = {};
        for (const phase of ["plan-review", "plan-case-review", "plan-eng-review"]) {
            const input = join(fx.stateRoot, "tmp", `${phase}.json`);
            writeFileSync(input, JSON.stringify({tasks: [], placeholder: `No new tasks from ${phase}.`}));
            inputs[phase] = input;
        }
        const blocks = [...genTasksSectionAggregate().matchAll(/```bash\n([\s\S]*?)\n```/g)];
        expect(blocks).toHaveLength(1);
        const script = blocks[0]![1]!;
        const env = {
            ...fx.env, PARAX_ROOT: ROOT, PLAN_FILE: fx.plan, PLAN_TEMP: staged,
            UI_SCOPE: "no", DESIGN_REVIEW_TASKS_INPUT: "none",
            PLAN_REVIEW_TASKS_INPUT: inputs["plan-review"]!,
            PLAN_CASE_REVIEW_TASKS_INPUT: inputs["plan-case-review"]!,
            PLAN_ENG_REVIEW_TASKS_INPUT: inputs["plan-eng-review"]!,
        };
        for (const title of titles) {
            const tasks = title === null ? [] : [{
                checked: false, priority: "P2", component: "auth", title,
                surfacedBy: "plan-review — Accepted login requirement", effortHuman: "~2h", effortCc: "~45min",
                files: ["src/login.ts"], verify: "bun test test/login.test.ts",
            }];
            writeFileSync(inputs["plan-review"]!, JSON.stringify({
                tasks, placeholder: title === null ? "No new tasks from plan-review." : null,
            }));
            const result = Bun.spawnSync(["bash", "-eu", "-c", script], {
                cwd: fx.repo, env, stdout: "pipe", stderr: "pipe",
            });
            expect(result.exitCode, result.stderr.toString()).toBe(0);
            expect(result.stdout.toString()).not.toContain("PHASE_TASKS_PUBLISHED=");
            const revision = runPlan(fx, "read-revision", staged);
            expect(revision.status, revision.stderr).toBe(0);
            const combined = JSON.parse(revision.stdout).implementationTasks;
            expect(combined.tasks).toEqual(tasks.map((task) => ({id: "T1", ...task})));
            expect(combined.placeholder).toBe(title === null ? "No tasks emitted from any review phase for this Plan." : null);
        }
        expect(taskRuns(fx)).toEqual([]);
        expect(planBody(fx.directory, fx.plan)).toBe(original);
    });

    test.each(["yes", "no"])("executes current stage inputs for UI_SCOPE=%s", (uiScope) => {
        const fx = fixture();
        const staged = stagePlan(fx);
        const original = planBody(fx.directory, fx.plan);
        const inputs: Record<string, string> = {};
        const phases = ["plan-review", "plan-design-review", "plan-case-review", "plan-eng-review"];
        for (const phase of phases) {
            const input = join(fx.stateRoot, "tmp", `${phase}.json`);
            const tasks = phase === "plan-eng-review" ? [] : [{
                checked: false, priority: "P2", component: "storage", title: `${phase} task`,
                surfacedBy: `${phase} — actual finding`, effortHuman: "~2h", effortCc: "~45min",
                files: ["src/storage.ts"], verify: "bun test test/storage.test.ts",
            }];
            writeFileSync(input, JSON.stringify({tasks, placeholder: tasks.length === 0 ? `No new tasks from ${phase}.` : null}));
            inputs[phase] = input;
        }
        const blocks = [...genTasksSectionAggregate().matchAll(/```bash\n([\s\S]*?)\n```/g)];
        expect(blocks).toHaveLength(1);
        const script = blocks[0]![1]!;
        const env = {
            ...fx.env, PARAX_ROOT: ROOT, PLAN_FILE: fx.plan, PLAN_TEMP: staged, UI_SCOPE: uiScope,
            PLAN_REVIEW_TASKS_INPUT: inputs["plan-review"]!,
            DESIGN_REVIEW_TASKS_INPUT: uiScope === "yes" ? inputs["plan-design-review"]! : "none",
            PLAN_CASE_REVIEW_TASKS_INPUT: inputs["plan-case-review"]!,
            PLAN_ENG_REVIEW_TASKS_INPUT: inputs["plan-eng-review"]!,
        };
        const beforeMissing = readFileSync(staged, "utf8");
        const missingPath = join(fx.root, "missing.json");
        const missing = Bun.spawnSync(["bash", "-c", script], {
            cwd: fx.repo, env: {...env, PLAN_CASE_REVIEW_TASKS_INPUT: missingPath},
            stdout: "pipe", stderr: "pipe",
        });
        expect(missing.exitCode).toBe(1);
        expect(missing.stderr.toString().trim()).toBe(`phase-tasks: UNREADABLE_IMPLEMENTATION_TASKS_INPUT: ${missingPath}`);
        expect(readFileSync(staged, "utf8")).toBe(beforeMissing);
        expect(taskRuns(fx)).toEqual([]);
        const result = Bun.spawnSync(["bash", "-eu", "-c", script], {
            cwd: fx.repo, env, stdout: "pipe", stderr: "pipe",
        });
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        const expected = phases.filter((phase) => uiScope === "yes" || phase !== "plan-design-review");
        expect(taskRuns(fx)).toEqual([]);
        const combined = readFileSync(staged, "utf8");
        for (const phase of expected.filter((candidate) => candidate !== "plan-eng-review")) {
            expect(combined).toContain(`${phase} task`);
        }
        expect(combined.includes("plan-design-review task")).toBe(uiScope === "yes");
        expect(planBody(fx.directory, fx.plan)).toBe(original);
        expect(Object.values(inputs).every((input) => existsSync(input))).toBe(true);

        const invalid = join(fx.stateRoot, "tmp", "invalid-case.json");
        writeFileSync(invalid, JSON.stringify({tasks: [{
            checked: false, priority: "P2", component: "storage", title: "Invalid task",
            surfacedBy: "plan-review — actual finding", effortHuman: "~2h", effortCc: "~45min",
            files: ["src/storage.ts"], verify: "bun test test/storage.test.ts",
        }], placeholder: null}));
        const before = taskRuns(fx);
        const failed = Bun.spawnSync(["bash", "-c", script], {
            cwd: fx.repo, env: {...env, PLAN_CASE_REVIEW_TASKS_INPUT: invalid}, stdout: "pipe", stderr: "pipe",
        });
        expect(failed.exitCode).not.toBe(0);
        expect(failed.stderr.toString()).toContain("invalid planning review source");
        expect(failed.stdout.toString()).not.toContain("PHASE_TASKS_AGGREGATED=");
        expect(taskRuns(fx)).toEqual(before);
        expect(readFileSync(staged, "utf8")).toBe(combined);
        expect(existsSync(invalid)).toBe(true);
        expect(Object.values(inputs).every((input) => existsSync(input))).toBe(true);
    });

    test("runs the generated emit and publish blocks and keeps the input when publication fails", () => {
        const fx = fixture();
        const staged = stagePlan(fx);
        const env = {...fx.env, PARAX_ROOT: ROOT, PLAN_TEMP: staged, PLAN_FILE: fx.plan};
        const emitBlocks = [...genTasksSectionEmit("plan-eng-review").matchAll(/```bash\n([\s\S]*?)\n```/g)].map((match) => match[1]!);
        expect(emitBlocks).toHaveLength(2);
        const created = Bun.spawnSync(["bash", "-eu", "-c", emitBlocks[0]!], {cwd: fx.repo, env, stdout: "pipe", stderr: "pipe"});
        expect(created.exitCode, created.stderr.toString()).toBe(0);
        const input = created.stdout.toString().trim().replace("IMPLEMENTATION_TASKS_INPUT=", "");
        const task = {
            checked: false, priority: "P1", component: "storage", title: "Emitted task",
            surfacedBy: "plan-eng-review — actual finding", effortHuman: "~2h", effortCc: "~45min",
            files: ["src/storage.ts"], verify: "bun test test/storage.test.ts",
        };
        writeFileSync(input, JSON.stringify({tasks: [task], placeholder: null}));
        const replaced = Bun.spawnSync(["bash", "-eu", "-c", emitBlocks[1]!], {
            cwd: fx.repo, env: {...env, IMPLEMENTATION_TASKS_INPUT: input}, stdout: "pipe", stderr: "pipe",
        });
        expect(replaced.exitCode, replaced.stderr.toString()).toBe(0);
        expect(runPlan(fx, "publish-revision", fx.plan, staged).status).toBe(0);
        const plan = runPlan(fx, "read-published", fx.plan);
        expect(plan.status, plan.stderr).toBe(0);
        expect(JSON.parse(plan.stdout).implementationTasks).toEqual({tasks: [{id: "T1", ...task}], placeholder: null});

        const [publishBlock, cleanup] = [...genPhaseTasksPublish("plan-eng-review").matchAll(/```bash\n([\s\S]*?)\n```/g)]
            .map(match => match[1]!);
        const options = {cwd: fx.repo, env: {...env, IMPLEMENTATION_TASKS_INPUT: input}, stdout: "pipe", stderr: "pipe"} as const;
        const published = Bun.spawnSync(["bash", "-eu", "-c", publishBlock!], options);
        expect(published.exitCode, published.stderr.toString()).toBe(0);
        const [receipt, readback] = published.stdout.toString().trim().split("\n");
        const runId = receipt!.match(/^PHASE_TASKS_PUBLISHED=(.+)$/)![1]!;
        const artifact = JSON.parse(readback!);
        expect(artifact.path).toBe(runId);
        expect(artifact.metadata).toMatchObject({phase: "plan-eng-review", plan: "tester--main-plan-20260829-010203.md", task_count: 1});
        expect(artifact.tasks).toEqual([{
            kind: "task", priority: task.priority, component: task.component, title: task.title,
            source_finding: "actual finding", effort_human: task.effortHuman, effort_cc: task.effortCc,
            files: task.files, verify: task.verify,
        }]);
        expect(existsSync(input)).toBe(true);
        const cleaned = Bun.spawnSync(["bash", "-eu", "-c", cleanup!], options);
        expect(cleaned.exitCode, cleaned.stderr.toString()).toBe(0);
        expect(existsSync(input)).toBe(false);

        const retained = join(fx.stateRoot, "tmp", "retained.json");
        writeFileSync(retained, "{}\n");
        const outside = join(fx.root, "outside-plan.md");
        writeFileSync(outside, planBody(fx.directory, fx.plan));
        const failed = Bun.spawnSync(["bash", "-c", publishBlock!], {
            cwd: fx.repo, env: {...env, PLAN_FILE: outside, IMPLEMENTATION_TASKS_INPUT: retained}, stdout: "pipe", stderr: "pipe",
        });
        expect(failed.exitCode).not.toBe(0);
        expect(existsSync(retained)).toBe(true);

        const designBlock = genPhaseTasksPublish("plan-design-review").match(/```bash\n([\s\S]*?)\n```/)![1]!;
        const design = Bun.spawnSync(["bash", "-eu", "-c", designBlock], {
            cwd: fx.repo, env: {...env, IMPLEMENTATION_TASKS_INPUT: retained}, stdout: "pipe", stderr: "pipe",
        });
        expect(design.exitCode, design.stderr.toString()).toBe(0);
        expect(design.stdout.toString()).toContain("PHASE_TASKS_PUBLISHED=");
        expect(design.stdout.toString()).toContain('"phase":"plan-design-review"');
        expect(existsSync(retained)).toBe(true);
    });
});
