#!/usr/bin/env bun
/**
 * @fileoverview 为 AGY 未能取得答案的原生提问返回公共降级指引
 */
import {directiveFor, hasAgyAnswers, isErrorResponse, readSessionKind} from "../../lib/platform/question-fallback.ts";

/**
 * 保留用户取消和有效答复，识别单题或多题中跳过的答案
 */
async function fallback() {
    const input = JSON.parse(await Bun.stdin.text());
    if (input?.hookEventName !== "PostToolUse" || input.toolCall?.name !== "ask_question") {
        return {};
    }
    const {error, result} = input;
    if (typeof error === "string" && /user cancel(?:led|ed) ask_question/i.test(error)) {
        return {};
    }
    const text = typeof result === "string" ? result.trim() : "";
    const answered = /^A\d+:/i.test(text) ? hasAgyAnswers(text) : !isErrorResponse(text) && !/^User Skipped$/i.test(text);
    const hasError = typeof error === "string" ? error.trim().length > 0 : Boolean(error);
    if (!hasError && answered) {
        return {};
    }
    return {overwriteResult: directiveFor(readSessionKind())};
}

if (import.meta.main) {
    console.log(JSON.stringify(await fallback()));
}
