#!/usr/bin/env bun
/**
 * @fileoverview 在 Codex 提问回执缺少答案时补充当前会话的提问指引
 */
import {directiveFor, isEmptyCodexAnswerResponse} from "../../../lib/question-fallback.ts";

/**
 * 根据原始问题编号核对工具回执
 */
async function main(): Promise<void> {
    const input = await Bun.stdin.json();
    if (input.hook_event_name !== "PostToolUse" || input.tool_name !== "request_user_input") {
        return;
    }
    // Codex 把答案对象序列化为字符串，问题列表仍是原生数组
    const raw = input.tool_response;
    const response = typeof raw === "string" && raw.trim() ? JSON.parse(raw) : raw;
    const questions: {id: string}[] = input.tool_input?.questions ?? [];
    if (!isEmptyCodexAnswerResponse(response) && questions.every(({id}) => Object.hasOwn(response.answers, id))) {
        return;
    }
    const kind = process.env.PARAX_SESSION_KIND === "spawned" ? "spawned" : "interactive";
    process.stdout.write(JSON.stringify({
        hookSpecificOutput: {hookEventName: "PostToolUse", additionalContext: directiveFor(kind)},
    }));
}

await main();
