/**
 * @fileoverview 验证阶段任务从计划节点到严格聚合写回的生产链路
 */

import {expect, test} from "bun:test";
import {mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {publishCasePlan} from "./helpers/plan-case-fixture.ts";
import {expectOrder} from "./helpers/test-contract-patterns.ts";

const ROOT = join(import.meta.dir, "..");

test("Autoplan consumes the strict phase family through the supported Plan writer", () => {
    const autoplan = readFileSync(join(ROOT, "skills/autoplan/SKILL.md"), "utf8");
    const start = autoplan.indexOf("### 4.1 Publish phase tasks");
    const end = autoplan.indexOf("### 4.2 Publish the reviewed Plan");
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    expectOrder(autoplan.slice(start, end),
        'parax-plan.ts" replace-tasks "$PLAN_TEMP" "$PHASE_INPUT"',
        'parax-phase-tasks.ts" publish "$PHASE" "$PLAN_FILE" "$PLAN_TEMP"',
        'parax-phase-tasks.ts" read "$PHASE_TASKS_RUN_ID"',
        "After all reads succeed, use the same applicable phase names for the published-source merge",
        'parax-phase-tasks.ts" aggregate-staged "$PLAN_FILE" "$PLAN_TEMP" "${AUTOPLAN_PHASES[@]}"',
    );

    const root = mkdtempSync(join(tmpdir(), "parax-lineage-"));
    const cwd = join(root, "repo");
    const env = {...process.env, HOME: root, TMPDIR: join(root, "tmp"), PARAX_STATE_ROOT: join(root, "state"),
        PARAX_PROJECT_SLUG: undefined, GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined};
    /**
     * 执行夹具命令并核对退出码
     * @param command 命令及参数
     * @param error 预期错误信息
     */
    function run(command: string[], error?: string): string {
        const result = spawnSync(command[0]!, command.slice(1), {cwd, env, encoding: "utf8"});
        expect(result.status, result.stderr).toBe(error ? 1 : 0);
        if (error) {
            expect(result.stderr).toContain(error);
        }
        return result.stdout;
    }
    const plan = [process.execPath, join(ROOT, "bin/parax-plan.ts")];
    const phase = [process.execPath, join(ROOT, "bin/parax-phase-tasks.ts")];
    try {
        mkdirSync(cwd);
        mkdirSync(env.TMPDIR);
        run(["git", "init", "-qb", "main"]);
        run(["git", "-c", "user.name=fixture", "-c", "user.email=t@fixture.test", "commit", "--allow-empty", "-qm", "fixture"]);
        const first = publishCasePlan(ROOT, cwd, env, "Retain work", "Restore progress");
        const second = publishCasePlan(ROOT, cwd, env, "Other work", "Keep it separate");
        const staged = run([...plan, "prepare-revision", first]).match(/^PLAN_TEMP=(.+)$/m)![1]!;
        const other = run([...plan, "prepare-revision", second]).match(/^PLAN_TEMP=(.+)$/m)![1]!;
        const input = join(root, "tasks.json");
        const task = {checked: false, priority: "P1", component: "progress", title: "Restore progress",
            surfacedBy: "plan-review — Existing work", files: ["src/progress.ts"], verify: "bun test", effortHuman: "~1h", effortCc: "~15min"};
        writeFileSync(input, JSON.stringify({tasks: [task], placeholder: null}));
        run([...plan, "replace-tasks", staged, input]);
        const path = run([...phase, "publish", "plan-review", first, staged]).match(/^PHASE_TASKS_PUBLISHED=(.+)$/m)![1]!;
        expect(JSON.parse(run([...phase, "read", path])).tasks[0].title).toBe(task.title);
        const target = run([...plan, "prepare-revision", first]).match(/^PLAN_TEMP=(.+)$/m)![1]!;
        run([...phase, "aggregate-staged", first, target, "plan-review"]);
        expect(JSON.parse(run([...plan, "read-revision", target])).implementationTasks.tasks).toEqual([{id: "T1", ...task}]);
        const before = readFileSync(other, "utf8");
        run([...phase, "aggregate-staged", first, other, "plan-review"], "PHASE_TASKS: INVALID_PLAN_REVISION");
        expect(readFileSync(other, "utf8")).toBe(before);
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
});
