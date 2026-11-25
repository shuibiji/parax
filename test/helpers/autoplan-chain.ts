/**
 * @fileoverview 提供 Autoplan 串联测试的转录和台账断言助手
 */
import {spawnSync} from "node:child_process";
import {join} from "node:path";
import type {ToolCall} from "./session-runner.ts";

/**
 * Autoplan 台账记录的测试读取形状
 */
export interface AutoplanLedgerRecord {
    type?: string;
    phase?: string;
    ts?: string;
    via?: string;
}

/**
 * 收集同一助手消息中的并行工具调用
 * @param transcript 会话转录事件
 * @returns 每条消息中的工具名称
 */
export function sameMessageToolGroups(
    transcript: readonly Record<string, unknown>[],
): string[][] {
    const groups: string[][] = [];
    for (const event of transcript) {
        if (event["type"] !== "assistant") {
            continue;
        }
        const content = (event["message"] as {content?: unknown[]} | undefined)
            ?.content ?? [];
        const names = content.flatMap((item) => {
            const block = item as {type?: string; name?: string};
            return block.type === "tool_use" && block.name ? [block.name] : [];
        });
        if (names.length > 1) {
            groups.push(names);
        }
    }
    return groups;
}

/**
 * 统计成功的评审台账写入调用
 * @param calls 工具调用记录
 * @returns 写入次数
 */
export function ledgerWriteInvocations(calls: readonly ToolCall[]): number {
    return calls.reduce((count, call) => {
        if (call.tool !== "Bash" || call.resultStatus !== "success") {
            return count;
        }
        const command = String(call.input["command"] ?? "");
        return count + [
            ...command.matchAll(/parax-review-log\.ts["']?\s+write\b/g),
        ].length;
    }, 0);
}

/**
 * 判断 Autoplan 的退出状态是否允许继续
 * @param exitReason 会话退出原因
 * @param finalPhaseSeen 是否已观察到最终阶段
 * @returns 是否可以继续
 */
export function chainExitCanProceed(
    exitReason: string,
    finalPhaseSeen: boolean,
): boolean {
    if (exitReason === "timeout") {
        return finalPhaseSeen;
    }
    return exitReason === "stopped_early" || exitReason === "success";
}

/**
 * 判断无 UI 的 Autoplan 是否已记全三个主审和两条复核记录
 * @param records 台账记录
 * @returns 台账是否完整
 */
export function autoplanLedgerComplete(
    records: readonly AutoplanLedgerRecord[],
): boolean {
    const phases = ["plan-review", "plan-eng-review"] as const;
    return phases.every((phase) =>
        records.some(
            (record) => record.type === phase && record.via === "autoplan",
        ) && records.some(
            (record) => record.type === "autoplan-voices" &&
                record.phase === phase && record.via === "autoplan",
        )
    ) && records.some((record) => record.type === "plan-case-review" && record.via === "autoplan");
}

/**
 * 从生产命令读取 Autoplan 台账记录
 * @param projectRoot 隔离项目根目录
 * @param runtimeRoot ParaX 运行时根目录
 * @returns 解析后的台账记录
 */
export function readAutoplanLedgerRecords(
    projectRoot: string,
    runtimeRoot: string,
): AutoplanLedgerRecord[] {
    const output = spawnSync(
        "bun",
        [join(runtimeRoot, "bin", "parax-review-log.ts"), "read"],
        {
            cwd: projectRoot,
            encoding: "utf8",
            timeout: 20_000,
            env: {
                ...process.env,
                HOME: projectRoot,
                PARAX_STATE_ROOT: join(projectRoot, ".parax"),
            },
        },
    ).stdout ?? "";
    const body = output.split("---HEAD---")[0]?.trim() ?? "";
    if (!body) {
        return [];
    }
    const parsed: unknown = JSON.parse(body);
    if (!Array.isArray(parsed)) {
        throw new Error(
            `review log output is not a JSON array: ${body.slice(0, 200)}`,
        );
    }
    return parsed as AutoplanLedgerRecord[];
}
