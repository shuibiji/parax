#!/usr/bin/env bun
/**
 * @fileoverview 只在 AGY 的 ParaX 主会话遭遇瞬时错误时原地续跑一次
 */
import {readFileSync} from "node:fs";
import {cleanAgySessions} from "../../../bin/parax-agy-safety.ts";
import {isApiRecoveryEnabled, isTransientApiErrorMessage, RECOVERY_PROMPT} from "../../../lib/api-recovery-common.ts";
import {hasAgyAnswers} from "./question-fallback-hook.ts";

/**
 * 从本轮用户输入核对原生 Skill 展开记录，提问后须有实际答案
 * @param path 宿主提供的会话记录路径
 * @param prompt 本轮原始输入
 */
function activeTurn(path: string, prompt: string): boolean {
    const command = /^\/(?:parax:)?parax-[a-z0-9-]+(?=\s|$)/.exec(prompt)?.[0];
    if (!command || !path) {
        return false;
    }
    let waiting = false;
    let active = false;
    for (const line of readFileSync(path, "utf8").trim().split("\n")) {
        const step = JSON.parse(line);
        if (step.type === "USER_INPUT") {
            active = step.source === "USER_EXPLICIT"
                && step.content.startsWith(`<USER_REQUEST>\n${prompt}\n</USER_REQUEST>`)
                && step.content.includes(`\n${command} is a [Slash Command]:\n<SKILL>`);
            waiting = false;
        } else if (active && step.type === "PLANNER_RESPONSE") {
            for (const call of step.tool_calls ?? []) {
                if (call.name === "ask_question") {
                    waiting = true;
                }
            }
        } else if (waiting && step.type === "GENERIC" && step.status === "DONE") {
            waiting = !hasAgyAnswers(step.content);
        }
    }
    return active && !waiting;
}

/**
 * 启动时清理过期会话，停止时仅对满足全部条件的原生事件请求续跑
 */
async function recover() {
    if (Boolean(process.env.PARAX_SUPERVISED_JOB_ID?.trim())) {
        return {};
    }
    const input = JSON.parse(await Bun.stdin.text());
    if (input.hookEventName === "SessionStart") {
        cleanAgySessions(input.conversationId);
        return {};
    }
    if (input.hookEventName !== "Stop" || !input.conversationId || input.conversationId !== input.rootConversationId
        || input.terminationReason !== "ERROR" || input.continuationActive !== false || input.executionNum !== 0
        || !isTransientApiErrorMessage(input.error) || !activeTurn(input.transcriptPath, input.lastUserInput)
        || !isApiRecoveryEnabled()) {
        return {};
    }
    return {decision: "continue", reason: RECOVERY_PROMPT};
}

if (import.meta.main) {
    try {
        console.log(JSON.stringify(await recover()));
    } catch (error) {
        console.error(`AGY recovery check failed: ${(error as Error).message}`);
        console.log("{}");
    }
}
