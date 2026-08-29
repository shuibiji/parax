/**
 * @fileoverview 在冻结状态下阻止写入边界外的文件
 */

import {
    checkFreezeBoundary,
    freezeStatePath,
    readFreezeBoundary,
} from "../../../lib/freeze-policy.ts";
import {deriveSlug} from "../../../bin/parax-slug.ts";

/**
 * 读取冻结状态和边界
 * @returns 冻结状态和边界
 */
function readFreezeState(): {frozen: boolean; boundary: string | null} {
    try {
        const slug = process.env.SLUG?.trim() || deriveSlug();
        const boundary = readFreezeBoundary(freezeStatePath(slug));
        return boundary === null
            ? {frozen: false, boundary: null}
            : {frozen: true, boundary};
    } catch {
        return {frozen: true, boundary: null};
    }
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
    const verdict = checkFreezeBoundary(boundary, filePath);
    if (verdict === "DENY") {
        const message = !filePath
            ? "[freeze] write blocked (fail-closed): hook payload has no file_path. Use /unfreeze to lift."
            : `[freeze] write to "${filePath}" blocked: outside the frozen boundary "${boundary}". Use /unfreeze to lift.`;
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
