#!/usr/bin/env bun
/**
 * @fileoverview 管理 Claude 中断恢复和 Codex 会话诊断，查看 AGY 恢复状态
 */

import {inspectAgyRecovery} from "../lib/recovery/agy-recovery.ts";
import {cancelCodexRecovery, inspectCodexRecovery} from "../lib/recovery/codex-recovery.ts";
import {
    cancelClaudeRecovery,
    inspectClaudeRecovery,
    runClaudeRecoveryWorker,
    CLAUDE_RECOVERY_WORKER_MARKER,
} from "../lib/recovery/claude-recovery.ts";

/**
 * 输出命令帮助
 * @param exitCode 进程退出码
 */
function usage(exitCode: number): never {
    process.stdout.write(
        "Usage: parax recovery status [--host claude|codex|agy]\n"
        + "       parax recovery cancel <session-id> [--host claude|codex|agy]\n",
    );
    process.exit(exitCode);
}

/**
 * 运行恢复命令入口
 * @returns 命令完成后的 Promise
 */
async function main(): Promise<void> {
    const argv = process.argv.slice(2);
    const hostIndex = argv.indexOf("--host");
    const host = hostIndex === -1 ? "claude" : argv.splice(hostIndex, 2)[1];
    if (host !== "claude" && host !== "codex" && host !== "agy") {
        usage(2);
    }
    const [command, ...args] = argv;
    if (command === "status" && args.length === 0) {
        const inspect = {claude: inspectClaudeRecovery, codex: inspectCodexRecovery, agy: inspectAgyRecovery};
        process.stdout.write(`${JSON.stringify(inspect[host](), null, 2)}\n`);
        return;
    }
    if (command === "cancel" && args.length === 1) {
        const sessionId = args[0]!;
        const cancel = {claude: cancelClaudeRecovery, codex: cancelCodexRecovery};
        const result = host === "agy"
            ? {cancelled: false, reason: "agy uses inline hook recovery with no queued sessions"}
            : cancel[host](sessionId);
        process.stdout.write(`${JSON.stringify(result)}\n`);
        process.exitCode = result.cancelled ? 0 : 1;
        return;
    }
    if (host === "claude" && command === "worker" && args.length === 3) {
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
