#!/usr/bin/env bun
/**
 * @fileoverview 在 Codex 提问回执缺少答案时补充当前会话的提问指引
 */
import {directiveFor, isEmptyCodexAnswerResponse, readSessionKind} from "../../lib/platform/question-fallback.ts";

/**
 * 根据原始问题编号核对工具回执
 */
async function main(): Promise<void> {
    const input = await Bun.stdin.json().catch(error => {
        if (error instanceof SyntaxError) {
            process.exit(0);
        }
        throw error;
    });
    if (input.hook_event_name !== "PostToolUse" || input.tool_name !== "request_user_input") {
        return;
    }
    // Codex 把答案对象序列化为字符串，问题列表仍是原生数组
    let response = input.tool_response;
    if (typeof response === "string") {
        try {
            response = JSON.parse(response);
        } catch {
            response = null;
        }
    }
    const questions: {id: string}[] = input.tool_input?.questions ?? [];
    if (!isEmptyCodexAnswerResponse(response) && questions.every(({id}) => Object.hasOwn(response.answers, id))) {
        return;
    }
    const kind = readSessionKind();
    process.stdout.write(JSON.stringify({
        hookSpecificOutput: {hookEventName: "PostToolUse", additionalContext: directiveFor(kind)},
    }));
}

await main();
