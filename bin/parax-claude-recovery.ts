#!/usr/bin/env bun
/**
 * @fileoverview 管理 Claude API 中断恢复和 Codex 会话诊断
 */

import {cancelCodexRecovery, inspectCodexRecovery} from "../lib/api-recovery/codex-recovery.ts";
import {
    cancelClaudeRecovery,
    inspectClaudeRecovery,
    runClaudeRecoveryWorker,
    CLAUDE_RECOVERY_WORKER_MARKER,
} from "../lib/api-recovery/claude-recovery.ts";

/**
 * 输出命令帮助
 * @param exitCode 进程退出码
 */
function usage(exitCode: number): never {
    process.stdout.write(
        "Usage: parax recovery status [--host codex]\n"
        + "       parax recovery cancel <session-id> [--host codex]\n",
    );
    process.exit(exitCode);
}

/**
 * 运行恢复命令入口
 * @returns 命令完成后的 Promise
 */
async function main(): Promise<void> {
    const argv = process.argv.slice(2);
    const host = argv.indexOf("--host");
    const codex = host !== -1;
    if (codex && argv.splice(host, 2)[1] !== "codex") {
        usage(2);
    }
    const [command, ...args] = argv;
    if (command === "status" && args.length === 0) {
        const result = codex ? inspectCodexRecovery() : inspectClaudeRecovery();
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
        return;
    }
    if (command === "cancel" && args.length === 1) {
        const sessionId = args[0]!;
        const result = codex ? cancelCodexRecovery(sessionId) : cancelClaudeRecovery(sessionId);
        process.stdout.write(`${JSON.stringify(result)}\n`);
        process.exitCode = result.cancelled ? 0 : 1;
        return;
    }
    if (!codex && command === "worker" && args.length === 3) {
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
