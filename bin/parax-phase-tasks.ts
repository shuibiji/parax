#!/usr/bin/env bun
/**
 * @fileoverview 解析并分发阶段任务命令
 */

import {aggregatePhaseTasksIntoPlan, publishPhaseTaskBatch, readPhaseTaskBatch, repositoryRoot} from "../lib/services/phase-tasks";

/**
 * 执行阶段任务命令
 * @param argv 命令参数
 * @returns 进程退出码
 */
function dispatch(argv: readonly string[]): number {
    try {
        const root = repositoryRoot();
        const command = argv[0] ?? "";
        if (command === "publish" && argv.length === 4) {
            const runId = publishPhaseTaskBatch(argv[1]!, argv[2]!, argv[3]!, root);
            process.stdout.write(`PHASE_TASKS_PUBLISHED=${runId}\n`);
            return 0;
        }
        if (command === "aggregate-staged" && argv.length >= 3) {
            const status = aggregatePhaseTasksIntoPlan(argv[1]!, argv[2]!, root, argv.slice(3));
            process.stdout.write(`PHASE_TASKS_AGGREGATED=${status}\n`);
            return 0;
        }
        if (command === "read" && argv.length === 2) {
            const batch = readPhaseTaskBatch(root, argv[1]!);
            process.stdout.write(`${JSON.stringify(batch)}\n`);
            return 0;
        }
        process.stderr.write(
            "Usage: parax-phase-tasks <publish <phase> <plan-ref> <task-source>"
            + " | aggregate-staged <plan-ref> <staged-plan.md> [phase ... | phase input.json ...] | read <run-id>>\n",
        );
        return 1;
    } catch (error) {
        process.stderr.write(`phase-tasks: ${(error as Error).message}\n`);
        return 1;
    }
}

if (import.meta.main) {
    process.exitCode = dispatch(process.argv.slice(2));
}
