/**
 * @fileoverview 检查当前会话的编辑目标是否位于项目 Freeze 边界内
 */
import {isAbsolute} from "node:path";
import {checkFreezeBoundary, freezeStatePath, readFreezeBoundary} from "../../../lib/freeze-policy.ts";
import {deriveSlug} from "../../../bin/parax-slug.ts";

/**
 * 输出宿主能识别的拒绝决定
 * @param reason 检查失败或越界原因
 */
function deny(reason: string): void {
    process.stdout.write(JSON.stringify({hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: `[freeze] ${reason}`,
    }}));
}

/**
 * 读取原生事件并检查编辑目标
 */
async function main(): Promise<void> {
    const input = JSON.parse(await Bun.stdin.text());
    if (!input || typeof input !== "object" || Array.isArray(input)
        || typeof input.hook_event_name !== "string" || !input.hook_event_name) {
        throw new Error("Hook event cannot be identified");
    }
    if (input.hook_event_name !== "PreToolUse") {
        process.stdout.write("{}");
        return;
    }
    if (typeof input.tool_name !== "string" || !input.tool_name
        || (input.tool_input !== undefined && (input.tool_input === null
            || typeof input.tool_input !== "object" || Array.isArray(input.tool_input)))) {
        throw new Error("Hook tool input has an invalid shape");
    }
    if (input.tool_name !== "Edit" && input.tool_name !== "Write") {
        process.stdout.write("{}");
        return;
    }
    const cwd = input.cwd === undefined ? process.cwd() : input.cwd;
    if (typeof cwd !== "string" || !isAbsolute(cwd)) {
        throw new Error("request cwd must be an absolute directory");
    }
    if (process.env.PARAX_STATE_ROOT !== undefined && !isAbsolute(process.env.PARAX_STATE_ROOT)) {
        throw new Error("Freeze state root must be absolute");
    }
    const slug = process.env.SLUG ?? deriveSlug(cwd);
    const boundary = readFreezeBoundary(freezeStatePath(slug));
    if (boundary !== null) {
        const path = input.tool_input?.file_path;
        if (typeof path !== "string" || path.length === 0) {
            throw new Error("Edit or Write requires a nonempty string file_path");
        }
        if (checkFreezeBoundary(boundary, path, cwd) === "DENY") {
            deny(`Target ${JSON.stringify(path)} is outside the frozen boundary ${JSON.stringify(boundary)}. Choose a new boundary or use /parax:unfreeze.`);
            return;
        }
    }
    process.stdout.write("{}");
}

if (import.meta.main) {
    main().catch((error) => {
        deny(`Edit check failed: ${(error as Error).message}`);
    });
}
