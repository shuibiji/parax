/**
 * @fileoverview 在冻结状态下阻止写入边界外的文件
 */

import {existsSync, readFileSync} from "node:fs";
import {homedir} from "node:os";
import {isAbsolute} from "node:path";

import {
    checkFreezeBoundary,
    expandFreezeBoundary,
} from "../../../lib/freeze-policy.ts";

// 文件存在时表示当前会话已经冻结
const FREEZE_STATE = `${homedir()}/.parax/freeze-dir.txt`;

/**
 * 读取冻结状态和边界
 * @returns 冻结状态和边界
 */
function readFreezeState(): {frozen: boolean; boundary: string | null} {
    if (!existsSync(FREEZE_STATE)) {
        return {frozen: false, boundary: null};
    }
    const boundary = readFileSync(FREEZE_STATE, "utf8").trim();
    return {frozen: true, boundary: boundary.length > 0 ? boundary : null};
}

/**
 * 输出符合 PreToolUse 合同的拒绝决定
 * @param reason 拒绝原因
 */
function deny(reason: string): void {
    process.stdout.write(JSON.stringify({
        hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: "deny",
            permissionDecisionReason: reason,
        },
    }));
}

/**
 * 读取写入请求并执行冻结边界检查
 */
async function main(): Promise<void> {
    let input: {tool_input?: {file_path?: string}} = {};
    try {
        input = JSON.parse(await Bun.stdin.text());
    } catch {
        deny("[freeze] hook payload is malformed — denying write (fail-closed). Use /unfreeze to lift.");
        return;
    }
    const {frozen, boundary} = readFreezeState();
    if (!frozen) {
        process.stdout.write(JSON.stringify({}));
        return;
    }
    if (boundary === null) {
        deny("[freeze] freeze state file exists but is empty (corrupted) — denying write (fail-closed). Use /unfreeze to lift.");
        return;
    }
    const filePath = input.tool_input?.file_path ?? null;
    const expanded = expandFreezeBoundary(boundary);
    const invalidBoundary = expanded === "/" || !isAbsolute(expanded);
    const verdict = checkFreezeBoundary(boundary, filePath);
    if (verdict === "DENY") {
        let message: string;
        if (invalidBoundary) {
            message = `[freeze] write blocked (fail-closed): frozen boundary "${boundary}" is invalid. Use /unfreeze to lift.`;
        } else if (!filePath) {
            message = "[freeze] write blocked (fail-closed): hook payload has no file_path. Use /unfreeze to lift.";
        } else {
            message = `[freeze] write to "${filePath}" blocked: outside the frozen boundary "${boundary}". Use /unfreeze to lift.`;
        }
        deny(message);
    } else {
        process.stdout.write(JSON.stringify({}));
    }
}

if (import.meta.main) {
    main().catch((error) => {
        process.stderr.write(`[freeze-hook] ${(error as Error).message}\n`);
        deny("[freeze] unexpected error — denying write (fail-closed).");
    });
}
