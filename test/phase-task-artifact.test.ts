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
    statSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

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
    if (!roots.some((root) => repo === join(root, "repo")) || !existsSync(repo)) {
        throw new Error("Git fixture must use an existing isolated repository directory");
    }
    const result = Bun.spawnSync(["git", ...args], {
        cwd: repo,
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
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
    const env = {...process.env, HOME: home, PARAX_STATE_ROOT: stateRoot, TMPDIR: temp};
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
    fx: Pick<Fixture, "plan">,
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
    const lines = ["# Plan", "", "## Problem Statement", "", "Build it."];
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
    writeFileSync(fx.plan, `${lines.join("\n")}\n`);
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
 * 列出已发布阶段任务文件
 * @param fx 隔离的测试环境
 * @returns 排序后的文件名
 */
function taskFiles(fx: Fixture): string[] {
    return readdirSync(fx.directory)
        .filter((name) => /^tasks-.*\.jsonl$/.test(name))
        .sort();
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
        const files = taskFiles(fx);
        expect(files).toHaveLength(1);
        expect(files[0]).toMatch(/^tasks-plan-eng-review-\d{8}-\d{6}\.jsonl$/);
        const path = join(fx.directory, files[0]!);
        const bytes = readFileSync(path, "utf8");
        expect(statSync(path).mode & 0o777).toBe(0o600);
        expect(bytes).not.toContain("\r");
        expect(bytes.endsWith("\n")).toBe(true);
        expect(bytes.endsWith("\n\n")).toBe(false);
        const lines = bytes.trimEnd().split("\n");
        expect(Object.keys(JSON.parse(lines[0]!))).toEqual([
            "kind", "phase", "plan", "commit", "branch", "task_count",
        ]);
        expect(Object.keys(JSON.parse(lines[1]!))).toEqual([
            "kind", "priority", "component", "files", "effort_human", "effort_cc",
            "title", "source_finding", "verify",
        ]);
        const parsed = JSON.parse(run(fx, "read", path).stdout);
        expect(parsed.metadata).toMatchObject({
            kind: "phase-complete",
            phase: "plan-eng-review",
            plan: "tester-main-plan-20260829-010203.md",
            branch: "main",
            task_count: 1,
        });
        expect(parsed.metadata).not.toHaveProperty("run_id");
        expect(parsed.tasks[0]).toMatchObject({
            source_finding: "Storage can fail",
            files: ["src/storage.ts"],
            effort_human: "~2h",
            effort_cc: "~45min",
        });
        expect(parsed.tasks[0]).not.toHaveProperty("phase");
        expect(parsed.tasks[0]).not.toHaveProperty("plan");
        expect(parsed.tasks[0]).not.toHaveProperty("commit");
    });

    test.each(["plan-review", "plan-design-review", "plan-case-review", "plan-eng-review"] as const)("publishes staged %s tasks under the selected durable Plan identity", (phase) => {
        const fx = fixture();
        const staged = stagePlan(fx);
        writePlan({plan: staged}, phase, [{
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
        const path = join(fx.directory, taskFiles(fx)[0]!);
        const artifact = JSON.parse(run(fx, "read", path).stdout);
        expect(artifact.metadata).toMatchObject({
            phase,
            plan: "tester-main-plan-20260829-010203.md",
            task_count: 1,
        });
        expect(artifact.tasks[0]).toMatchObject({
            title: "Clarify the requirement",
            source_finding: "Requirement needs evidence",
            effort_human: "~15min",
            effort_cc: "~15min",
        });
        expect(Object.keys(artifact.tasks[0])).toEqual([
            "kind", "priority", "component", "files", "effort_human", "effort_cc",
            "title", "source_finding", "verify",
        ]);
        expect(artifact.tasks[0]).not.toHaveProperty("id");
        expect(artifact.tasks[0]).not.toHaveProperty("run_id");
        expect(artifact.tasks[0]).not.toHaveProperty("branch");
        expect(artifact.tasks[0]).not.toHaveProperty("source_id");
    });

    test("publishes one explicit zero-task record", () => {
        const fx = fixture();
        writePlan(fx, "plan-eng-review", []);

        const result = run(fx, "publish", "plan-eng-review", fx.plan, fx.plan);

        expect(result.status, result.stderr).toBe(0);
        const lines = readFileSync(join(fx.directory, taskFiles(fx)[0]!), "utf8")
            .trimEnd().split("\n");
        expect(lines).toHaveLength(1);
        expect(JSON.parse(lines[0]!)).toMatchObject({kind: "phase-complete", task_count: 0});
    });

    test("publishes each phase from its task source and deduplicates exact retries", () => {
        const fx = fixture();
        writeFileSync(fx.plan, [
            "# Plan",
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
        for (const phase of ["plan-review", "plan-design-review", "plan-eng-review"] as const) {
            const first = run(fx, "publish", phase, fx.plan, fx.plan);
            expect(first.status, first.stderr).toBe(0);
            const repeated = run(fx, "publish", phase, fx.plan, fx.plan);
            expect(repeated.status, repeated.stderr).toBe(0);
            expect(repeated.stdout).toBe(first.stdout);
        }
        const files = taskFiles(fx);
        expect(files).toHaveLength(3);
        for (const file of files) {
            const artifact = JSON.parse(run(fx, "read", join(fx.directory, file)).stdout);
            expect(artifact.metadata.task_count).toBe(1);
            expect(artifact.tasks[0]).not.toHaveProperty("source_id");
        }
    });

    test("scopes publication retries by Plan, phase, current commit, and branch", () => {
        const fx = fixture();
        const first = run(fx, "publish", "plan-eng-review", fx.plan, fx.plan);
        expect(first.status, first.stderr).toBe(0);
        const otherPlan = join(fx.directory, "other-main-plan-20260829-010203.md");
        writeFileSync(otherPlan, readFileSync(fx.plan));
        const other = run(fx, "publish", "plan-eng-review", otherPlan, otherPlan);
        expect(other.status, other.stderr).toBe(0);
        const phase = run(fx, "publish", "plan-review", fx.plan, fx.plan);
        expect(phase.status, phase.stderr).toBe(0);
        const retry = run(fx, "publish", "plan-eng-review", fx.plan, fx.plan);
        expect(retry.status, retry.stderr).toBe(0);
        expect(retry.stdout).toBe(first.stdout);
        expect(taskFiles(fx)).toHaveLength(3);

        git(fx.repo, "commit", "--allow-empty", "-qm", "Next fixture commit");
        const changed = run(fx, "publish", "plan-eng-review", fx.plan, fx.plan);
        expect(changed.status, changed.stderr).toBe(0);
        expect(changed.stdout).not.toBe(first.stdout);
        const read = run(fx, "read", changed.stdout.trim().replace("PHASE_TASKS_PUBLISHED=", ""));
        expect(read.status, read.stderr).toBe(0);
        const firstRead = run(fx, "read", first.stdout.trim().replace("PHASE_TASKS_PUBLISHED=", ""));
        expect(firstRead.status, firstRead.stderr).toBe(0);
        expect(JSON.parse(read.stdout).metadata.commit).not.toBe(JSON.parse(firstRead.stdout).metadata.commit);
        expect(JSON.parse(read.stdout).tasks).toEqual(JSON.parse(firstRead.stdout).tasks);
        const repeated = run(fx, "publish", "plan-eng-review", fx.plan, fx.plan);
        expect(repeated.status, repeated.stderr).toBe(0);
        expect(repeated.stdout).toBe(changed.stdout);
        expect(taskFiles(fx)).toHaveLength(4);

        git(fx.repo, "checkout", "-qb", "other");
        const branched = run(fx, "publish", "plan-eng-review", fx.plan, fx.plan);
        expect(branched.status, branched.stderr).toBe(0);
        expect(branched.stdout).not.toBe(changed.stdout);
        const branchedRead = run(fx, "read", branched.stdout.trim().replace("PHASE_TASKS_PUBLISHED=", ""));
        expect(JSON.parse(branchedRead.stdout).metadata.branch).toBe("other");
        expect(taskFiles(fx)).toHaveLength(5);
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
        expect(taskFiles(fx)).toHaveLength(1);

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
        expect(taskFiles(fx)).toHaveLength(2);
    });

    test("rejects invalid Plan identity and phase lineage without publishing", () => {
        const fx = fixture();
        const outside = join(fx.root, "tester-main-plan-20260829-010203.md");
        writeFileSync(outside, readFileSync(fx.plan, "utf8"));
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
        writeFileSync(
            fx.plan,
            readFileSync(fx.plan, "utf8").replace(
                "plan-review — Storage can fail",
                "unknown-review — Storage can fail",
            ),
        );
        const wrongPhase = run(fx, "publish", "plan-eng-review", fx.plan, fx.plan);
        expect(wrongPhase.status).toBe(1);
        expect(wrongPhase.stderr).toContain("invalid planning review source");

        writeFileSync(fx.plan, "# Plan\n\n## Unknown\nBroken.\n");
        const malformed = run(fx, "publish", "plan-eng-review", fx.plan, fx.plan);
        expect(malformed.status).toBe(1);
        expect(malformed.stderr).toContain("unknown Plan section");
        expect(taskFiles(fx)).toEqual([]);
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
            stderr: await new Response(child.stderr).text(),
        })));

        expect(results).toEqual(Array.from({length: 3}, () => ({exitCode: 0, stderr: ""})));
        const files = taskFiles(fx);
        expect(files).toHaveLength(1);
        expect(run(fx, "read", join(fx.directory, files[0]!)).status).toBe(0);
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
            writeFileSync(fx.plan, "# Plan\n\n## Problem Statement\n\nBuild it.\n");
        }
        const before = readFileSync(fx.plan, "utf8");
        const staged = stagePlan(fx);
        const input = designTaskInput(fx, {tasks: [DESIGN_TASK], placeholder: null});
        const written = runPlan(fx, "replace-tasks", staged, input);
        expect(written.status, written.stderr).toBe(0);
        const revision = runPlan(fx, "read-revision", staged);
        expect(revision.status, revision.stderr).toBe(0);
        const snapshot = JSON.parse(revision.stdout);
        expect(snapshot.implementationTasks).toEqual({tasks: [{id: "T1", ...DESIGN_TASK}], placeholder: null});
        expect(readFileSync(fx.plan, "utf8")).toBe(before);
        expect(taskFiles(fx)).toEqual([]);
        const published = runPlan(fx, "publish-revision", fx.plan, staged);
        expect(published.status, published.stderr).toBe(0);
        const planRead = runPlan(fx, "read-published", fx.plan);
        expect(planRead.status, planRead.stderr).toBe(0);
        expect(JSON.parse(planRead.stdout)).toEqual({...snapshot, planPath: fx.plan});
        const result = run(fx, "publish", "plan-design-review", fx.plan, fx.plan);
        expect(result.status, result.stderr).toBe(0);
        const path = result.stdout.trim().replace("PHASE_TASKS_PUBLISHED=", "");
        const read = run(fx, "read", path);
        expect(read.status, read.stderr).toBe(0);
        const artifact = JSON.parse(read.stdout);
        expect(artifact.metadata).toMatchObject({
            phase: "plan-design-review",
            plan: "tester-main-plan-20260829-010203.md",
            task_count: 1,
        });
        expect(artifact.metadata.commit).toMatch(/^[a-f0-9]{40}$/);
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
        expect(taskFiles(fx)).toHaveLength(1);
        expect(readFileSync(fx.plan, "utf8")).toBe(snapshot.body);
        expect(existsSync(input)).toBe(true);
    });

    test("publishes only phase-complete after replacing prior Plan tasks with the design placeholder", () => {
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
        const before = readFileSync(fx.plan, "utf8");
        const result = run(fx, "publish", "plan-design-review", fx.plan, fx.plan);
        expect(result.status, result.stderr).toBe(0);
        const path = result.stdout.trim().replace("PHASE_TASKS_PUBLISHED=", "");
        const lines = readFileSync(path, "utf8").trimEnd().split("\n");
        expect(lines).toHaveLength(1);
        expect(JSON.parse(lines[0]!)).toMatchObject({kind: "phase-complete", task_count: 0});
        expect(readFileSync(fx.plan, "utf8")).toBe(before);
    });

    test("rejects closed input and task field violations before publication", () => {
        const fx = fixture();
        const before = readFileSync(fx.plan, "utf8");
        const missingEffort = {...DESIGN_TASK} as Record<string, unknown>;
        delete missingEffort["effortCc"];
        const values = [
            {tasks: [DESIGN_TASK], placeholder: null, extra: true},
            {tasks: [missingEffort], placeholder: null},
            {tasks: [{...DESIGN_TASK, extra: true}], placeholder: null},
            ...[
                {checked: true}, {priority: "P0"}, {component: ""}, {title: ""},
                {surfacedBy: "unknown-review — Other finding"}, {surfacedBy: "plan-design-review — "},
                {effortHuman: "S"}, {effortCc: "~0h"}, {files: []}, {verify: ""},
            ].map((change) => ({tasks: [{...DESIGN_TASK, ...change}], placeholder: null})),
            {tasks: [], placeholder: null},
            {tasks: [], placeholder: ""},
            {tasks: [DESIGN_TASK], placeholder: "No new tasks from plan-design-review."},
        ];
        const staged = stagePlan(fx);
        for (const value of values) {
            const input = designTaskInput(fx, value);
            const written = runPlan(fx, "replace-tasks", staged, input);
            const result = written.status === 0
                ? run(fx, "publish", "plan-design-review", fx.plan, staged)
                : written;
            expect(result.status, JSON.stringify(value)).not.toBe(0);
            expect(result.stderr).toMatch(/IMPLEMENTATION_TASKS|PHASE_TASKS|Implementation Tasks|Plan task/);
            expect(taskFiles(fx)).toEqual([]);
            expect(readFileSync(fx.plan, "utf8")).toBe(before);
        }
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
        writeFileSync(fx.plan, "# Plan\n\n## Unknown\n\nBroken.\n");
        const result = run(fx, "publish", "plan-design-review", fx.plan, fx.plan);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain("INVALID_PLAN_ARTIFACT");
        expect(taskFiles(fx)).toEqual([]);
    });
});

describe("phase task aggregation", () => {
    test("filters current applicability without deleting history or changing default aggregation", () => {
        const fx = fixture();
        const phases = ["plan-review", "plan-design-review", "plan-case-review", "plan-eng-review"] as const;
        for (const phase of phases) {
            writePlan(fx, phase, [{priority: "P2", component: "shared", title: phase,
                finding: "Confirmed implementation work", effortHuman: "~1h", effortCc: "~15min",
                files: ["src/shared.ts"], verify: "bun test"}]);
            const published = run(fx, "publish", phase, fx.plan, fx.plan);
            expect(published.status, published.stderr).toBe(0);
        }
        const history = taskFiles(fx).map((name) => [name, readFileSync(join(fx.directory, name), "utf8")]);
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
        expect(taskFiles(fx).map((name) => [name, readFileSync(join(fx.directory, name), "utf8")])).toEqual(history);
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
            const failing = {...fx, env: {...fx.env, PATH: `${fakeBin}:${fx.env.PATH}`, FAIL_GIT: subcommand}};
            const result = run(failing, "aggregate-staged", fx.plan, staged);
            expect(result.status, subcommand).not.toBe(0);
            expect(result.stderr).toContain("PHASE_TASKS:");
            expect(readFileSync(staged, "utf8")).toBe(before);
        }
    });

    test("selects latest phase runs and deduplicates exact tasks by priority", () => {
        const fx = fixture();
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
        const otherPlan = join(fx.directory, "tester-main-plan-20260830-010203.md");
        writePlan({plan: otherPlan}, "plan-eng-review", task("Other plan task"));
        expect(run(fx, "publish", "plan-eng-review", otherPlan, otherPlan).status).toBe(0);
        const staged = stagePlan(fx);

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
    test("rejects reordered fields and blocks aggregation", () => {
        const fx = fixture();
        expect(run(fx, "publish", "plan-eng-review", fx.plan, fx.plan).status).toBe(0);
        const path = join(fx.directory, taskFiles(fx)[0]!);
        const rows = readFileSync(path, "utf8").trimEnd().split("\n").map((line) => JSON.parse(line));
        const metadata = rows[0];
        rows[0] = {
            phase: metadata.phase,
            kind: metadata.kind,
            plan: metadata.plan,
            commit: metadata.commit,
            branch: metadata.branch,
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
        const path = join(fx.directory, taskFiles(fx)[0]!);
        const rows = readFileSync(path, "utf8").trimEnd().split("\n")
            .map((line) => JSON.parse(line) as Record<string, unknown>);
        rows[1]!["effort_human"] = "~0h";
        writeFileSync(path, `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`);

        const read = run(fx, "read", path);
        expect(read.status).toBe(1);
        expect(read.stderr).toContain(
            "effort_human must match ~<positive integer><min|h|d|w>",
        );
    });

    test("rejects invalid UTF-8, oversized files, and linked formal inputs", () => {
        const invalid = fixture();
        expect(run(invalid, "publish", "plan-eng-review", invalid.plan, invalid.plan).status).toBe(0);
        const invalidArtifact = join(invalid.directory, taskFiles(invalid)[0]!);
        writeFileSync(invalidArtifact, Buffer.from([0xc3, 0x28]));
        const invalidRead = run(invalid, "read", invalidArtifact);
        expect(invalidRead.status).toBe(1);
        expect(invalidRead.stderr).toContain("must be valid UTF-8");

        writeFileSync(invalidArtifact, Buffer.alloc(16 * 1024 * 1024 + 1, 0x61));
        const oversized = run(invalid, "read", invalidArtifact);
        expect(oversized.status).toBe(1);
        expect(oversized.stderr).toContain("exceeds 16777216 bytes");

        const linked = fixture();
        const source = join(linked.root, "linked-plan.md");
        writeFileSync(source, readFileSync(linked.plan, "utf8"));
        rmSync(linked.plan);
        symlinkSync(source, linked.plan);
        const linkedPublish = run(linked, "publish", "plan-eng-review", linked.plan, linked.plan);
        expect(linkedPublish.status).toBe(1);
        expect(linkedPublish.stderr).toContain("Plan must be a regular file");
    });

    test("cleans abandoned atomic temps, preserves active writers, and rejects other candidates", () => {
        const fx = fixture();
        const staged = stagePlan(fx);
        const atomicId = "123e4567-e89b-42d3-a456-426614174000";
        const abandoned = join(
            fx.directory,
            `tasks-plan-review-20260829-010203.jsonl.99999999.${atomicId}.tmp`,
        );
        const active = join(
            fx.directory,
            `tasks-plan-review-20260829-010204.jsonl.${process.pid}.${atomicId}.tmp`,
        );
        writeFileSync(abandoned, "partial");
        writeFileSync(active, "active");
        expect(run(fx, "aggregate-staged", fx.plan, staged).status).toBe(0);
        expect(existsSync(abandoned)).toBe(false);
        expect(readFileSync(active, "utf8")).toBe("active");

        writeFileSync(join(fx.directory, "tasks-broken.jsonl"), "broken\n");
        const rejected = run(fx, "aggregate-staged", fx.plan, staged);
        expect(rejected.status).toBe(1);
        expect(rejected.stderr).toContain("invalid phase task candidate");
    });
});

describe("emitted phase aggregation commands", () => {
    test.each([
        ["unchanged tasks", ["Keep email login", "Keep email login"], [1, 1]],
        ["reverted tasks", ["Keep email login", "Use passkey login", "Keep email login", "Keep email login"], [1, 2, 3, 3]],
        ["reverted empty tasks", [null, "Use passkey login", null, null], [1, 2, 3, 3]],
    ] as const)("aggregates %s from the current published inputs", (_scenario, titles, counts) => {
        const fx = fixture();
        const staged = stagePlan(fx);
        const original = readFileSync(fx.plan, "utf8");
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
        const history = new Map<string, string>();
        for (const [index, title] of titles.entries()) {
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
            const receipt = result.stdout.toString().split("\n")
                .find((line) => line.startsWith("PHASE_TASKS_PUBLISHED=") && line.includes("/tasks-plan-review-"));
            expect(receipt).toBeDefined();
            const read = run(fx, "read", receipt!.slice("PHASE_TASKS_PUBLISHED=".length));
            expect(read.status, read.stderr).toBe(0);
            const published = JSON.parse(read.stdout);
            expect(published.metadata.task_count).toBe(tasks.length);
            expect(published.tasks.map((task: {title: string}) => task.title)).toEqual(tasks.map((task) => task.title));
            const revision = runPlan(fx, "read-revision", staged);
            expect(revision.status, revision.stderr).toBe(0);
            const combined = JSON.parse(revision.stdout).implementationTasks;
            expect(combined.tasks).toEqual(tasks.map((task) => ({id: "T1", ...task})));
            expect(combined.placeholder).toBe(title === null ? "No tasks emitted from any review phase for this Plan." : null);
            const files = taskFiles(fx);
            expect(files).toHaveLength(counts[index]! + 2);
            for (const [file, content] of history) {
                expect(readFileSync(join(fx.directory, file), "utf8")).toBe(content);
            }
            for (const file of files) {
                history.set(file, readFileSync(join(fx.directory, file), "utf8"));
            }
            expect(readFileSync(fx.plan, "utf8")).toBe(original);
        }
    });

    test.each(["yes", "no"])("executes current stage inputs for UI_SCOPE=%s", (uiScope) => {
        const fx = fixture();
        const staged = stagePlan(fx);
        const original = readFileSync(fx.plan, "utf8");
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
        const missing = Bun.spawnSync(["bash", "-c", script], {
            cwd: fx.repo, env: {...env, PLAN_CASE_REVIEW_TASKS_INPUT: join(fx.root, "missing.json")},
            stdout: "pipe", stderr: "pipe",
        });
        expect(missing.exitCode).toBe(1);
        expect(missing.stderr.toString()).toContain("missing current phase input");
        expect(taskFiles(fx)).toEqual([]);
        const result = Bun.spawnSync(["bash", "-eu", "-c", script], {
            cwd: fx.repo, env, stdout: "pipe", stderr: "pipe",
        });
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        const expected = phases.filter((phase) => uiScope === "yes" || phase !== "plan-design-review");
        const published = taskFiles(fx).map((file) => JSON.parse(run(fx, "read", join(fx.directory, file)).stdout));
        expect(published.map((artifact) => artifact.metadata.phase).sort()).toEqual([...expected].sort());
        expect(published.find((artifact) => artifact.metadata.phase === "plan-eng-review").metadata.task_count).toBe(0);
        const combined = readFileSync(staged, "utf8");
        for (const phase of expected.filter((phase) => phase !== "plan-eng-review")) {
            expect(combined).toContain(`${phase} task`);
        }
        expect(combined.includes("plan-design-review task")).toBe(uiScope === "yes");
        expect(readFileSync(fx.plan, "utf8")).toBe(original);
        expect(Object.values(inputs).every((input) => existsSync(input))).toBe(true);

        const invalid = join(fx.stateRoot, "tmp", "invalid-case.json");
        writeFileSync(invalid, JSON.stringify({tasks: [{
            checked: false, priority: "P2", component: "storage", title: "Invalid task",
            surfacedBy: "qa — actual finding", effortHuman: "~2h", effortCc: "~45min",
            files: ["src/storage.ts"], verify: "bun test test/storage.test.ts",
        }], placeholder: null}));
        const before = taskFiles(fx);
        const failed = Bun.spawnSync(["bash", "-c", script], {
            cwd: fx.repo, env: {...env, PLAN_CASE_REVIEW_TASKS_INPUT: invalid}, stdout: "pipe", stderr: "pipe",
        });
        expect(failed.exitCode).not.toBe(0);
        expect(failed.stderr.toString()).toContain("invalid planning review source");
        expect(failed.stdout.toString()).not.toContain("PHASE_TASKS_AGGREGATED=");
        expect(taskFiles(fx)).toEqual(before);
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
        writeFileSync(input, JSON.stringify({tasks: [{
            checked: false, priority: "P1", component: "storage", title: "Emitted task",
            surfacedBy: "plan-eng-review — actual finding", effortHuman: "~2h", effortCc: "~45min",
            files: ["src/storage.ts"], verify: "bun test test/storage.test.ts",
        }], placeholder: null}));
        const replaced = Bun.spawnSync(["bash", "-eu", "-c", emitBlocks[1]!], {
            cwd: fx.repo, env: {...env, IMPLEMENTATION_TASKS_INPUT: input}, stdout: "pipe", stderr: "pipe",
        });
        expect(replaced.exitCode, replaced.stderr.toString()).toBe(0);
        expect(runPlan(fx, "publish-revision", fx.plan, staged).status).toBe(0);

        const publishBlock = [...genPhaseTasksPublish("plan-eng-review").matchAll(/```bash\n([\s\S]*?)\n```/g)]
            .map((match) => match[1]).join("\n");
        const published = Bun.spawnSync(["bash", "-eu", "-c", publishBlock], {
            cwd: fx.repo, env: {...env, IMPLEMENTATION_TASKS_INPUT: input}, stdout: "pipe", stderr: "pipe",
        });
        expect(published.exitCode, published.stderr.toString()).toBe(0);
        const artifact = JSON.parse(run(fx, "read", join(fx.directory, taskFiles(fx)[0]!)).stdout);
        expect(artifact.tasks.map((item: {title: string}) => item.title)).toEqual(["Emitted task"]);
        expect(existsSync(input)).toBe(false);

        const retained = join(fx.stateRoot, "tmp", "retained.json");
        writeFileSync(retained, "{}\n");
        const outside = join(fx.root, "outside-plan.md");
        writeFileSync(outside, readFileSync(fx.plan));
        const failed = Bun.spawnSync(["bash", "-c", publishBlock], {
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
