#!/usr/bin/env bun
/**
 * @fileoverview 为 AGY 未能取得答案的原生提问返回公共降级指引
 */
import {directiveFor, isErrorResponse} from "../../../lib/question-fallback.ts";

/**
 * 判断原生编号答案是否完整，保留用户正文中的错误提示文字
 * @param text 工具结果或会话记录中的答复
 */
export function hasAgyAnswers(text: string): boolean {
    return /^A1:[ \t]*\S/m.test(text) && !/^A\d+:[ \t]*(?:User Skipped)?[ \t]*$/im.test(text);
}

/**
 * 保留用户取消和有效答复，识别单题或多题中跳过的答案
 */
async function fallback() {
    const input = JSON.parse(await Bun.stdin.text());
    if (input?.hookEventName !== "PostToolUse" || input.toolCall?.name !== "ask_question") {
        return {};
    }
    const {error, result} = input;
    if (/user cancel(?:led|ed) ask_question/i.test(error)) {
        return {};
    }
    const text = typeof result === "string" ? result.trim() : "";
    const answered = /^A\d+:/i.test(text) ? hasAgyAnswers(text) : !isErrorResponse(text) && !/^User Skipped$/i.test(text);
    if (!error?.trim() && answered) {
        return {};
    }
    return {overwriteResult: directiveFor(process.env.PARAX_SESSION_KIND === "spawned" ? "spawned" : "interactive")};
}

if (import.meta.main) {
    console.log(JSON.stringify(await fallback()));
}
