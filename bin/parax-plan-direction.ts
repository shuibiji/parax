#!/usr/bin/env bun
/**
 * @fileoverview 分发方向文档命令并输出执行结果
 */
import {listPlanDirectionArchiveCandidates, archivePlanDirection, findLatestPlanDirection, readPlanDirection, writePlanDirection} from "../lib/services/plan-direction";

/**
 * 执行 Plan Direction 子命令
 * @param argv CLI 参数
 * @returns 进程退出码
 */
function dispatch(argv: readonly string[]): number {
    const [command = "", argument = "", ...extra] = argv;
    if (extra.length > 0) {
        throw new Error("unexpected Plan Direction arguments");
    }
    if (command === "write" && argument.length > 0) {
        process.stdout.write(`PLAN_DIRECTION=${writePlanDirection(argument)}\n`);
        return 0;
    }
    if (command === "latest" && argument.length === 0) {
        process.stdout.write(`PLAN_DIRECTION=${findLatestPlanDirection()}\n`);
        return 0;
    }
    if (command === "read" && argument.length > 0) {
        process.stdout.write(readPlanDirection(argument).content);
        return 0;
    }
    if (command === "archive-candidates" && argument.length === 0) {
        process.stdout.write(`${JSON.stringify(listPlanDirectionArchiveCandidates())}\n`);
        return 0;
    }
    if (command === "archive" && argument.length > 0) {
        process.stdout.write(`PLAN_DIRECTION_ARCHIVED=${archivePlanDirection(argument)}\n`);
        return 0;
    }
    throw new Error(
        "Usage: parax-plan-direction.ts <write <input.json> | latest | read <direction-id> | archive-candidates | archive <direction-id>>",
    );
}

if (import.meta.main) {
    try {
        process.exitCode = dispatch(process.argv.slice(2));
    } catch (error) {
        process.stderr.write(`plan-direction: ${(error as Error).message}\n`);
        process.exitCode = 1;
    }
}
