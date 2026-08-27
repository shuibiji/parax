#!/usr/bin/env bun
/**
 * @fileoverview 运行、查看和取消 Claude API 中断恢复
 */

import {
    cancelClaudeRecovery,
    inspectClaudeRecovery,
    runClaudeRecoveryWorker,
    CLAUDE_RECOVERY_WORKER_MARKER,
} from "../lib/claude-recovery.ts";

/**
 * 输出命令帮助
 * @param exitCode 进程退出码
 */
function usage(exitCode: number): never {
    process.stdout.write(
        "Usage: parax recovery status\n"
        + "       parax recovery cancel <session-id>\n",
    );
    process.exit(exitCode);
}

/**
 * 运行恢复命令入口
 * @returns 命令完成后的 Promise
 */
async function main(): Promise<void> {
    const [command, ...args] = process.argv.slice(2);
    if (command === "status" && args.length === 0) {
        const result = inspectClaudeRecovery();
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
        return;
    }
    if (command === "cancel" && args.length === 1) {
        const sessionId = args[0]!;
        const result = cancelClaudeRecovery(sessionId);
        process.stdout.write(`${JSON.stringify(result)}\n`);
        process.exitCode = result.cancelled ? 0 : 1;
        return;
    }
    if (command === "worker" && args.length === 3) {
        const [sessionId = "", token = "", marker = ""] = args;
        if (marker !== CLAUDE_RECOVERY_WORKER_MARKER) {
            process.exitCode = 2;
            return;
        }
        process.exitCode = await runClaudeRecoveryWorker(sessionId, token);
        return;
    }
    usage(command === undefined || command === "--help" || command === "-h" ? 0 : 2);
}

if (import.meta.main) {
    await main();
}
