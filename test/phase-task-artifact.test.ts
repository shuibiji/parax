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
 * 将规范任务节点写入夹具计划
 * @param fx 隔离夹具
 * @param phase 任务来源阶段
 * @param tasks 任务语义值
 */
function writePlan(
    fx: Pick<Fixture, "plan">,
    phase: "plan-review" | "plan-design-review" | "plan-eng-review",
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
            "kind", "phase", "plan", "commit", "task_count",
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
            task_count: 1,
        });
        expect(parsed.metadata).not.toHaveProperty("run_id");
        expect(parsed.metadata).not.toHaveProperty("branch");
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

    test.each(["plan-review", "plan-design-review", "plan-eng-review"] as const)("publishes staged %s tasks under the selected durable Plan identity", (phase) => {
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
 * @param fx 隔离夹具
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
