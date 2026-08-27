/**
 * @fileoverview 检查 Claude PreToolUse 中可能造成破坏的 Bash 命令
 */

import {
    CAREFUL_VERDICT,
    checkCareful,
} from "../../../lib/careful-policy.ts";

export {
    CAREFUL_VERDICT,
    checkCareful,
    type CarefulVerdict,
} from "../../../lib/careful-policy.ts";

/**
 * 读取 Hook 输入并输出权限判定
 */
async function main(): Promise<void> {
    let input: {tool_input?: {command?: string}} = {};
    try {
        input = JSON.parse(await Bun.stdin.text());
    } catch {
        process.stdout.write(JSON.stringify({}));
        return;
    }
    const verdict = checkCareful(input.tool_input?.command ?? null);
    if (verdict === CAREFUL_VERDICT.ASK) {
        const command = input.tool_input?.command ?? "unknown";
        process.stdout.write(JSON.stringify({
            hookSpecificOutput: {
                hookEventName: "PreToolUse",
                permissionDecision: "ask",
                permissionDecisionReason: `[careful] potentially destructive command: ${command}. Confirm to proceed.`,
            },
        }));
    } else {
        process.stdout.write(JSON.stringify({}));
    }
}

if (import.meta.main) {
    main().catch((error) => {
        process.stderr.write(`[careful-hook] ${(error as Error).message}\n`);
        process.stdout.write(JSON.stringify({}));
    });
}
