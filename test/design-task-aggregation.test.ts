/**
 * @fileoverview 验证设计和工程评审任务的去重、排序和计划隔离
 *
 * Tier: gate · Cost: free · Method: execute extracted production Bash with synthetic task runs.
 */
import {afterEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

import {genTasksSectionAggregate} from "../scripts/resolvers/gen-tasks-section.ts";

const ROOT = join(import.meta.dir, "..");
const homes: string[] = [];

interface TaskRecord extends Record<string, unknown> {
    kind: "task";
    phase: "plan-review" | "design-review" | "plan-eng-review";
    run_id: string;
    branch: string;
    commit: string;
    plan: string;
    source_id: string;
    priority: "P1" | "P2" | "P3";
    component: string;
    files: string[];
    title: string;
    source_finding: string;
    verify: string;
}

/**
 * 在仓库中执行 Git 命令
 * @param args Git 参数
 * @returns 标准输出
 */
function git(...args: string[]): string {
    const result = spawnSync("git", args, {cwd: ROOT, encoding: "utf8", timeout: 15_000});
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trim();
}

/**
 * 提取任务聚合器的 Bash 脚本
 * @returns 可执行脚本
 */
function aggregateBash(): string {
    const match = /```bash\n([\s\S]*?)\n```/.exec(genTasksSectionAggregate());
    expect(match, "task aggregator has no Bash block").not.toBeNull();
    return match![1]!.replaceAll("${PARAX_ROOT}", ROOT);
}

/**
 * 计算当前分支的任务键
 * @returns 分支任务键
 */
function branchKey(): string {
    const result = spawnSync(
        "bun",
        [join(ROOT, "bin", "parax-slug.ts"), "branch", git("branch", "--show-current")],
        {cwd: ROOT, encoding: "utf8", timeout: 15_000},
    );
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trim();
}

/**
 * 创建任务记录
 * @param phase 评审阶段
 * @param runId 运行编号
 * @param overrides 覆盖字段
 * @returns 任务记录
 */
function task(
    phase: TaskRecord["phase"],
    runId: string,
    overrides: Partial<TaskRecord> = {},
): TaskRecord {
    return {
        kind: "task",
        phase,
        run_id: runId,
        branch: branchKey(),
        commit: git("rev-parse", "HEAD"),
        plan: "selected-plan.md",
        source_id: "T1",
        priority: "P2",
        component: phase,
        files: [`${phase}.ts`],
        title: `implement ${phase}`,
        source_finding: `finding from ${phase}`,
        verify: "bun test",
        ...overrides,
    };
}

/**
 * 创建阶段完成记录
 * @param phase 评审阶段
 * @param runId 运行编号
 * @param taskCount 任务数量
 * @param plan 计划文件
 * @returns 阶段完成记录
 */
function complete(
    phase: TaskRecord["phase"],
    runId: string,
    taskCount: number,
    plan = "selected-plan.md",
): Record<string, unknown> {
    return {
        kind: "phase-complete",
        phase,
        run_id: runId,
        branch: branchKey(),
        commit: git("rev-parse", "HEAD"),
        plan,
        task_count: taskCount,
    };
}

/**
 * 执行任务聚合脚本
 * @param files 各任务文件的记录
 * @param selectedPlan 选定的计划文件
 * @returns 聚合正文和覆盖标志
 */
function runAggregate(
    files: Record<string, unknown>[][],
    selectedPlan = "selected-plan.md",
): {agg: string; overwrite: string} {
    const home = mkdtempSync(join(tmpdir(), "parax-design-task-aggregate-"));
    homes.push(home);
    const slugResult = spawnSync("bun", [join(ROOT, "bin", "parax-slug.ts")], {
        cwd: ROOT,
        encoding: "utf8",
        timeout: 15_000,
        env: {...process.env, HOME: home},
    });
    expect(slugResult.status, slugResult.stderr).toBe(0);
    const dir = join(home, ".parax", "projects", slugResult.stdout.trim());
    mkdirSync(dir, {recursive: true});
    for (const [index, records] of files.entries()) {
        const phase = records[0]?.["phase"] ?? "design-review";
        writeFileSync(
            join(dir, `tasks-${phase}-20260822-00000${index}.jsonl`),
            records.map((record) => JSON.stringify(record)).join("\n") + "\n",
        );
    }
    const outputPath = join(home, "aggregate.txt");
    const overwritePath = join(home, "overwrite.txt");
    const planPath = join(home, selectedPlan);
    writeFileSync(planPath, "# Selected plan\n");
    const script = [
        `PLAN_FILE=${JSON.stringify(planPath)}`,
        aggregateBash(),
        `printf '%s' "$AGG" > ${JSON.stringify(outputPath)}`,
        `printf '%s' "$OVERWRITE" > ${JSON.stringify(overwritePath)}`,
    ].join("\n");
    const result = spawnSync("bash", ["-c", script], {
        cwd: ROOT,
        encoding: "utf8",
        timeout: 60_000,
        env: {...process.env, HOME: home},
    });
    expect(result.status, result.stderr).toBe(0);
    return {
        agg: readFileSync(outputPath, "utf8"),
        overwrite: readFileSync(overwritePath, "utf8"),
    };
}

afterEach(() => {
    for (const home of homes.splice(0)) {
        rmSync(home, {recursive: true, force: true});
    }
});

describe("design and engineering task aggregation", () => {
    test("phase-local source IDs render in plan, design, then engineering order", () => {
        const planRun = "20260822T000000Z-1";
        const designRun = "20260822T000001Z-1";
        const engRun = "20260822T000002Z-1";
        const result = runAggregate([
            [complete("plan-review", planRun, 1), task("plan-review", planRun)],
            [complete("design-review", designRun, 1), task("design-review", designRun)],
            [complete("plan-eng-review", engRun, 1), task("plan-eng-review", engRun)],
        ]);

        expect(result.overwrite).toBe("1");
        expect(result.agg.match(/\*\*T1 \(/g)).toHaveLength(1);
        expect(result.agg.match(/\*\*T2 \(/g)).toHaveLength(1);
        expect(result.agg.match(/\*\*T3 \(/g)).toHaveLength(1);
        expect(result.agg.indexOf("plan-review")).toBeLessThan(
            result.agg.indexOf("design-review"),
        );
        expect(result.agg.indexOf("design-review")).toBeLessThan(
            result.agg.indexOf("plan-eng-review"),
        );
    });

    test("exact component, sorted files, and title duplicates collapse once", () => {
        const designRun = "20260822T000003Z-1";
        const engRun = "20260822T000004Z-1";
        const duplicate = {
            component: "shared",
            files: ["b.ts", "a.ts"],
            title: "implement shared behavior",
        };
        const result = runAggregate([
            [
                complete("design-review", designRun, 1),
                task("design-review", designRun, {...duplicate, priority: "P2"}),
            ],
            [
                complete("plan-eng-review", engRun, 1),
                task("plan-eng-review", engRun, {
                    ...duplicate,
                    files: ["a.ts", "b.ts"],
                    priority: "P1",
                }),
            ],
        ]);

        expect(result.agg.split("implement shared behavior").length - 1).toBe(1);
        expect(result.agg).toContain("**T1 (P1)**");
        expect(result.agg).not.toContain("**T2 (");
    });

    test("tasks from another plan on the same branch never enter the selected plan", () => {
        const abandonedPlan = "abandoned-plan.md";
        const selectedPlan = "selected-plan.md";
        const designRun = "20260822T000007Z-1";
        const engRun = "20260822T000008Z-1";
        const result = runAggregate([
            [
                complete("design-review", designRun, 1, abandonedPlan),
                task("design-review", designRun, {
                    plan: abandonedPlan,
                    title: "task from abandoned plan",
                }),
            ],
            [
                complete("plan-eng-review", engRun, 1, selectedPlan),
                task("plan-eng-review", engRun, {
                    plan: selectedPlan,
                    title: "task for selected plan",
                }),
            ],
        ], selectedPlan);

        expect(result.overwrite).toBe("1");
        expect(result.agg).toContain("task for selected plan");
        expect(result.agg).not.toContain("task from abandoned plan");
    });

    test("a newest zero-task completion supersedes an older non-empty run", () => {
        const oldRun = "20260822T000005Z-1";
        const emptyRun = "20260822T000006Z-1";
        const result = runAggregate([
            [
                complete("design-review", oldRun, 1),
                task("design-review", oldRun, {title: "stale design task"}),
            ],
            [complete("design-review", emptyRun, 0)],
        ]);

        expect(result.agg).not.toContain("stale design task");
        expect(result.agg).toContain("No tasks emitted");
        expect(result.overwrite).toBe("0");
    });
});
