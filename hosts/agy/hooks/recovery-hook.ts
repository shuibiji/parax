#!/usr/bin/env bun
/**
 * @fileoverview 只在 AGY 的 ParaX 主会话遭遇瞬时错误时原地续跑一次
 */
import {cleanAgySessions} from "../../../bin/parax-agy-safety.ts";
import {handleAgyRecoveryHook} from "../../../lib/api-recovery/agy-recovery.ts";
import {isSupervisedSession} from "../../../lib/api-recovery/api-recovery.ts";

/**
 * 跳过受管会话，启动时清理过期会话，其余事件交给恢复逻辑
 */
async function recover() {
    if (isSupervisedSession()) {
        return {};
    }
    const input = JSON.parse(await Bun.stdin.text());
    if (input.hookEventName === "SessionStart") {
        cleanAgySessions(input.conversationId);
        return {};
    }
    return handleAgyRecoveryHook(input);
}

if (import.meta.main) {
    try {
        console.log(JSON.stringify(await recover()));
    } catch (error) {
        console.error(`AGY recovery check failed: ${(error as Error).message}`);
        console.log("{}");
    }
}
