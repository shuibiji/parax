#!/usr/bin/env bun
/**
 * @fileoverview 在 AskUserQuestion 失败后注入对应会话类型的降级指令
 */

import {spawnSync} from "node:child_process";
import {appendFileSync, existsSync, mkdirSync} from "node:fs";
import {homedir} from "node:os";
import {dirname, join, resolve} from "node:path";

/**
 * AskUserQuestion 钩子的输入字段
 */
interface HookStdin {
    hook_event_name?: string;
    tool_name?: string;
    tool_response?: unknown;
    cwd?: string;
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
 * 解析需要回显给宿主的实际事件名称
 * @param stdin 钩子输入
 * @returns 受支持的事件名称
 */
function resolveEvent(stdin: HookStdin): FallbackEvent {
    return stdin.hook_event_name === "PostToolUseFailure" ? "PostToolUseFailure" : "PostToolUse";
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
 * 探测当前 Claude 会话类型
 * @param cwd 当前工作目录
 * @returns 会话类型
 */
export function sessionKind(cwd?: string): "spawned" | "headless" | "interactive" {
    try {
        const here = dirname(new URL(import.meta.url).pathname);
        const bin = resolve(here, "..", "..", "..", "bin", "parax-session-kind");
        const result = spawnSync("bun", [bin], {
            encoding: "utf-8",
            timeout: 3000,
            cwd: cwd && existsSync(cwd) ? cwd : undefined,
        });
        const output = (result.stdout || "").trim();
        if (output === "spawned" || output === "headless" || output === "interactive") {
            return output;
        }
    } catch (error) {
        logHookError(`sessionKind: ${(error as Error).message}`);
    }
    return "interactive";
}

/**
 * 生成当前会话类型的 AskUserQuestion 降级指令
 * @param kind 会话类型
 * @returns 降级指令
 */
export function directiveFor(kind: "spawned" | "headless" | "interactive"): string {
    const lead = "The AskUserQuestion call did not return a usable answer (error / missing result). If the question may already have been shown, keep it pending and wait; do not retry or send a prose question. Only after confirming it was not shown: retry the same errored call once if not already retried, then follow the session fallback if it still fails without showing a question: ";
    switch (kind) {
        case "spawned":
            return lead + "SESSION_KIND=spawned — auto-choose the recommended option only for ordinary choices. For destructive or irreversible choices, report the decision to the parent session for explicit confirmation; never auto-choose. Do not emit prose or BLOCK for ordinary choices.";
        case "headless":
            return lead + "SESSION_KIND=headless — BLOCKED; no human can answer.";
        case "interactive":
        default:
            return lead + "SESSION_KIND=interactive — render the decision as PROSE: ELI10, Recommendation, one paragraph per choice with Completeness and (recommended) marker. Tell user to reply with a letter, then STOP.";
    }
}

/**
 * 处理 AskUserQuestion 结果并按需注入降级上下文
 */
async function main(): Promise<void> {
    const raw = await readStdin();
    if (!raw.trim()) {
        return defer("PostToolUse");
    }
    let stdin: HookStdin;
    try {
        stdin = JSON.parse(raw);
    } catch (error) {
        logHookError(`stdin parse: ${(error as Error).message}`);
        return defer("PostToolUse");
    }

    const event = resolveEvent(stdin);
    const toolName = stdin.tool_name || "";
    if (toolName !== "AskUserQuestion" && !/^mcp__.+__AskUserQuestion$/.test(toolName)) {
        return defer(event);
    }
    if (!isErrorResponse(stdin.tool_response)) {
        return defer(event);
    }

    inject(event, directiveFor(sessionKind(stdin.cwd)));
}

if (import.meta.main) {
    main().catch((error) => {
        logHookError(`main crash: ${(error as Error).message}`);
        defer("PostToolUse");
    });
}
