/**
 * @fileoverview 判断 AGY 主会话遇到瞬时错误后是否可以原地续跑
 */
import {readFileSync} from "node:fs";
import {hasAgyAnswers} from "../platform/question-fallback.ts";
import {isApiRecoveryEnabled, isSupervisedSession, isTransientApiErrorMessage, RECOVERY_PROMPT} from "./recovery.ts";

interface AgyRecoveryHookInput {
    hookEventName: string;
    conversationId: string;
    rootConversationId: string;
    terminationReason: string;
    continuationActive: boolean;
    executionNum: number;
    error: unknown;
    transcriptPath: string;
    lastUserInput: string;
}

/**
 * 读取 AGY 恢复开关，原地续跑没有排队会话
 * @param env 读取恢复开关的运行环境
 */
export function inspectAgyRecovery(env: Readonly<NodeJS.ProcessEnv> = process.env) {
    return {enabled: isApiRecoveryEnabled(env), mode: "inline_hook" as const, sessions: 0, records: [] as const};
}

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
    try {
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
    } catch {
        return false;
    }
    return active && !waiting;
}

/**
 * 仅在本轮技能执行中断且没有待答问题时请求续跑一次
 * @param input AGY 原生事件
 * @param env 读取恢复开关的运行环境
 */
export function handleAgyRecoveryHook(
    input: AgyRecoveryHookInput,
    env: Readonly<NodeJS.ProcessEnv> = process.env,
): {decision: "continue"; reason: string} | Record<string, never> {
    if (isSupervisedSession(env) || input.hookEventName !== "Stop"
        || !input.conversationId || input.conversationId !== input.rootConversationId
        || input.terminationReason !== "ERROR" || input.continuationActive !== false || input.executionNum !== 0
        || !isTransientApiErrorMessage(input.error) || !activeTurn(input.transcriptPath, input.lastUserInput)
        || !isApiRecoveryEnabled(env)) {
        return {};
    }
    return {decision: "continue", reason: RECOVERY_PROMPT};
}
