#!/usr/bin/env bun
/**
 * @fileoverview 在 AskUserQuestion 失败后注入对应会话类型的降级指令
 */

import {appendFileSync, mkdirSync} from "node:fs";
import {join} from "node:path";
import {paraxStateRoot} from "../../lib/config/settings.ts";
import {directiveFor, isErrorResponse, readSessionKind} from "../../lib/platform/question-fallback.ts";

/**
 * AskUserQuestion 钩子的输入字段
 */
interface HookStdin {
    hook_event_name?: string;
    tool_name?: string;
    tool_response?: unknown;
    error?: unknown;
    is_interrupt?: boolean;
}

// 钩子支持回显的事件名称
type FallbackEvent = "PostToolUse" | "PostToolUseFailure";

/**
 * 将钩子错误追加到本地日志
 * @param message 错误信息
 */
function logHookError(message: string): void {
    try {
        const root = paraxStateRoot();
        mkdirSync(root, {recursive: true, mode: 0o700});
        appendFileSync(
            join(root, "hook-errors.log"),
            `${new Date().toISOString()} auq-error-fallback-hook: ${message}\n`,
            {mode: 0o600},
        );
    } catch {
        // 写日志失败时继续宿主会话
    }
}

/**
 * 读取带超时保护的标准输入
 * @returns 标准输入文本
 */
function readStdin(): Promise<string> {
    return new Promise((resolveInput) => {
        let buffer = "";
        /**
         * 结束读取并关闭仍在等待输入的管道
         */
        const finish = (): void => {
            clearTimeout(timer);
            process.stdin.removeAllListeners();
            process.stdin.pause();
            process.stdin.unref?.();
            process.stdin.destroy();
            resolveInput(buffer);
        };
        const timer = setTimeout(finish, 2_000);
        process.stdin.setEncoding("utf-8");
        process.stdin.on("data", (chunk) => {
            buffer += chunk;
        });
        process.stdin.on("end", finish);
        process.stdin.on("error", finish);
    });
}

/**
 * 回显事件名称并结束钩子
 * @param event 事件名称
 */
function defer(event: FallbackEvent): void {
    process.stdout.write(JSON.stringify({hookSpecificOutput: {hookEventName: event}}));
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
}

/**
 * 处理 AskUserQuestion 结果并按需注入降级上下文
 */
async function main(): Promise<void> {
    const raw = await readStdin();
    if (!raw.trim()) {
        return;
    }
    let stdin: HookStdin;
    try {
        stdin = JSON.parse(raw);
    } catch (error) {
        logHookError(`stdin parse: ${(error as Error).message}`);
        return;
    }

    const event = stdin?.hook_event_name;
    if (event !== "PostToolUse" && event !== "PostToolUseFailure") {
        return;
    }
    const toolName = stdin.tool_name || "";
    if (toolName !== "AskUserQuestion" && !/^mcp__.+__AskUserQuestion$/.test(toolName)) {
        return defer(event);
    }
    if (event === "PostToolUseFailure") {
        const {error} = stdin;
        const hasError = typeof error === "string" ? error.trim().length > 0 : Boolean(error);
        if (stdin.is_interrupt || !hasError) {
            return defer(event);
        }
    } else if (!isErrorResponse(stdin.tool_response)) {
        return defer(event);
    }
    inject(event, directiveFor(readSessionKind()));
}

if (import.meta.main) {
    main().catch((error) => {
        logHookError(`main crash: ${(error as Error).message}`);
    });
}
