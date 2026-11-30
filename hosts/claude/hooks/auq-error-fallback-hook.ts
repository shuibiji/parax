#!/usr/bin/env bun
/**
 * @fileoverview 在 AskUserQuestion 失败后注入对应会话类型的降级指令
 */

import {appendFileSync, mkdirSync} from "node:fs";
import {homedir} from "node:os";
import {join} from "node:path";

/**
 * AskUserQuestion 钩子的输入字段
 */
interface HookStdin {
    hook_event_name?: string;
    tool_name?: string;
    tool_response?: unknown;
    error?: string;
    is_interrupt?: boolean;
}

// 钩子支持回显的事件名称
type FallbackEvent = "PostToolUse" | "PostToolUseFailure";

/**
 * 计算 ParaX 状态根目录
 * @returns 状态根目录
 */
function stateRoot(): string {
    return process.env.PARAX_STATE_ROOT || join(homedir(), ".parax");
}

/**
 * 将钩子错误追加到本地日志
 * @param message 错误信息
 */
function logHookError(message: string): void {
    try {
        const root = stateRoot();
        mkdirSync(root, {recursive: true});
        appendFileSync(
            join(root, "hook-errors.log"),
            `${new Date().toISOString()} auq-error-fallback-hook: ${message}\n`,
        );
    } catch {
        // 钩子日志失败不能阻断宿主会话
    }
}

/**
 * 读取带超时保护的标准输入
 * @returns 标准输入文本
 */
function readStdin(): Promise<string> {
    return new Promise((resolveInput) => {
        let buffer = "";
        process.stdin.setEncoding("utf-8");
        process.stdin.on("data", (chunk) => {
            buffer += chunk;
        });
        process.stdin.on("end", () => resolveInput(buffer));
        process.stdin.on("error", () => resolveInput(buffer));
        setTimeout(() => resolveInput(buffer), 2000);
    });
}

/**
 * 回显事件名称并结束钩子
 * @param event 事件名称
 */
function defer(event: FallbackEvent): void {
    process.stdout.write(JSON.stringify({hookSpecificOutput: {hookEventName: event}}));
    process.exit(0);
}

/**
 * 注入降级上下文并结束钩子
 * @param event 事件名称
 * @param additionalContext 降级上下文
 */
function inject(event: FallbackEvent, additionalContext: string): void {
    process.stdout.write(JSON.stringify({
        hookSpecificOutput: {hookEventName: event, additionalContext},
    }));
    process.exit(0);
}

/**
 * 判断工具响应是否缺少可用答案
 * @param response 工具响应
 * @returns 响应是否表示错误或缺失结果
 */
export function isErrorResponse(response: unknown): boolean {
    if (response === null || response === undefined) {
        return true;
    }
    if (typeof response === "string") {
        const normalized = response.trim();
        if (normalized === "") {
            return true;
        }
        return /tool result missing/i.test(normalized);
    }
    if (typeof response === "object") {
        const record = response as Record<string, unknown>;
        if (record.is_error === true || record.isError === true) {
            return true;
        }
        if (typeof record.error === "string" && record.error.trim() !== "") {
            return true;
        }
        const content = record.content;
        if (typeof content === "string") {
            return /tool result missing/i.test(content);
        }
        if (Array.isArray(content)) {
            const text = content.map((entry) => (
                typeof entry === "string" ? entry : (entry as Record<string, unknown>)?.text ?? ""
            )).join(" ");
            return /tool result missing/i.test(text);
        }
    }
    return false;
}

/**
 * 生成当前会话类型的 AskUserQuestion 降级指令
 * @param kind 会话类型
 * @returns 降级指令
 */
export function directiveFor(kind: "spawned" | "interactive"): string {
    const lead = "If the question may have reached the user, wait for the original answer. If it was never shown, follow the skill's own instructions to stop or ask in text. Otherwise retry the same call at most once. Use any answer it returns. If delivery is uncertain, wait. If it definitely failed again before showing the question, follow the session rule below. ";
    switch (kind) {
        case "spawned":
            return lead + "SESSION_KIND=spawned. Do not ask in chat. Take a recommended option only within the authority the user gave you. Leave decisions that need the user's own approval pending.";
        case "interactive":
        default:
            return lead + "SESSION_KIND=interactive. Ask the same question in chat and wait. Use the skill's question format if it has one.";
    }
}

/**
 * 处理 AskUserQuestion 结果并按需注入降级上下文
 */
async function main(): Promise<void> {
    const raw = await readStdin();
    if (!raw.trim()) {
        process.exit(0);
    }
    let stdin: HookStdin;
    try {
        stdin = JSON.parse(raw);
    } catch (error) {
        logHookError(`stdin parse: ${(error as Error).message}`);
        process.exit(0);
    }

    const event = stdin?.hook_event_name;
    if (event !== "PostToolUse" && event !== "PostToolUseFailure") {
        process.exit(0);
    }
    const toolName = stdin.tool_name || "";
    if (toolName !== "AskUserQuestion" && !/^mcp__.+__AskUserQuestion$/.test(toolName)) {
        return defer(event);
    }
    if (event === "PostToolUseFailure") {
        if (stdin.is_interrupt || !stdin.error?.trim()) {
            return defer(event);
        }
    } else if (!isErrorResponse(stdin.tool_response)) {
        return defer(event);
    }
    inject(event, directiveFor(process.env["PARAX_SESSION_KIND"] === "spawned" ? "spawned" : "interactive"));
}

if (import.meta.main) {
    main().catch((error) => {
        logHookError(`main crash: ${(error as Error).message}`);
        process.exit(0);
    });
}
