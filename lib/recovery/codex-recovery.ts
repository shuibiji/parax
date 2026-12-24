/**
 * @fileoverview 记录 Codex 主会话的瞬时请求失败，供查看和取消
 */
import {existsSync, readdirSync, readFileSync, rmSync} from "node:fs";
import {join} from "node:path";

import codex from "../../hosts/codex.ts";
import {isApiRecoveryEnabled, isSupervisedSession, isTransientApiErrorMessage, MAX_RECOVERY_FAILURES} from "./recovery.ts";
import {writeFileAtomic} from "../file-write.ts";
import {paraxStateRoot} from "../config/settings.ts";
import {HOST_DIR, runtimeRoot} from "../platform/host-install.ts";

interface CodexEvent {
    hook_event_name: string;
    session_id: string;
    turn_id?: string;
    cwd: string;
    agent_id?: string;
    prompt?: string;
    kind?: string;
    status?: string;
    error?: string;
    attempt_number?: number;
}

interface CodexRecoverySession {
    sessionId: string;
    turnId: string;
    cwd: string;
    skill: string;
    status: "active" | "failed";
    failures: number;
    lastError: string | null;
    attemptNumber: number | null;
}

/**
 * 返回独立于安全审批的会话目录
 * @param env 路径环境变量
 */
function sessionsDir(env: Readonly<NodeJS.ProcessEnv>): string {
    return join(paraxStateRoot(env), "codex-recovery", "sessions");
}

/**
 * 定位指定会话的诊断文件
 * @param sessionId 宿主会话编号
 * @param env 路径环境变量
 */
function sessionFile(sessionId: string, env: Readonly<NodeJS.ProcessEnv>): string {
    return join(sessionsDir(env), `${encodeURIComponent(sessionId)}.json`);
}

/**
 * 读取单份会话诊断，文件缺失或损坏时返回空值
 * @param path 会话诊断文件路径
 */
function readSessionFile(path: string): CodexRecoverySession | null {
    try {
        const state = JSON.parse(readFileSync(path, "utf8"));
        return state !== null && typeof state === "object" && !Array.isArray(state) ? state : null;
    } catch {
        return null;
    }
}

/**
 * 列出当前活跃的 ParaX 轮次和最近一次请求失败
 * @param env 路径环境变量
 */
export function inspectCodexRecovery(env: Readonly<NodeJS.ProcessEnv> = process.env) {
    const dir = sessionsDir(env);
    const records: CodexRecoverySession[] = [];
    if (existsSync(dir)) {
        for (const name of readdirSync(dir)) {
            if (name.endsWith(".json")) {
                const state = readSessionFile(join(dir, name));
                if (state) {
                    records.push(state);
                }
            }
        }
    }
    return {sessions: records.length, records};
}

/**
 * 撤销指定会话的诊断并停止接收该轮后续请求
 * @param sessionId 宿主会话编号
 * @param env 路径环境变量
 */
export function cancelCodexRecovery(sessionId: string, env: Readonly<NodeJS.ProcessEnv> = process.env) {
    const path = sessionFile(sessionId, env);
    if (!existsSync(path)) {
        return {cancelled: false, reason: "session not found"};
    }
    rmSync(path, {force: true});
    return {cancelled: true, reason: "session removed"};
}

/**
 * 仅为本轮明确调用的 ParaX 技能跟踪主会话采样请求
 * @param input Codex 原生事件
 * @param env 路径环境变量
 */
export function handleCodexRecoveryHook(input: CodexEvent, env: Readonly<NodeJS.ProcessEnv> = process.env): void {
    if (isSupervisedSession(env)) {
        return;
    }
    const {session_id: sessionId, turn_id: turnId, cwd, hook_event_name: event} = input;
    if (!sessionId || input.agent_id) {
        return;
    }
    const path = sessionFile(sessionId, env);
    if (event === "UserPromptSubmit") {
        const skill = input.prompt?.match(/^\s*\$parax-([a-z0-9-]+)(?:\s|$)/)?.[1];
        if (!skill || !turnId || !cwd || !existsSync(join(runtimeRoot(codex), HOST_DIR.CODEX_SKILLS, `parax-${skill}`, "SKILL.md"))
            || !isApiRecoveryEnabled(env)) {
            cancelCodexRecovery(sessionId, env);
            return;
        }
        const state: CodexRecoverySession = {
            sessionId, turnId, cwd, skill, status: "active", failures: 0, lastError: null, attemptNumber: null,
        };
        writeFileAtomic(path, JSON.stringify(state), 0o600);
        return;
    }
    if (event === "SessionEnd") {
        cancelCodexRecovery(sessionId, env);
        return;
    }
    const state = readSessionFile(path);
    if (!state || state.turnId !== turnId || state.cwd !== cwd) {
        return;
    }
    if (event === "Stop" || event === "Interrupt") {
        cancelCodexRecovery(sessionId, env);
        return;
    }
    if (input.kind !== "sampling" || (event !== "PreModelRequest" && event !== "PostModelRequest")) {
        return;
    }
    if (event === "PreModelRequest" || input.status === "completed") {
        if (state.status === "failed" || (input.status === "completed" && state.failures)) {
            state.status = "active";
            state.lastError = null;
            state.attemptNumber = null;
            if (input.status === "completed") {
                state.failures = 0;
            }
            writeFileAtomic(path, JSON.stringify(state), 0o600);
        }
        return;
    }
    if (input.status === "cancelled") {
        cancelCodexRecovery(sessionId, env);
        return;
    }
    if (input.status !== "failed" || !isTransientApiErrorMessage(input.error)) {
        return;
    }
    if (!isApiRecoveryEnabled(env)) {
        cancelCodexRecovery(sessionId, env);
        return;
    }
    // 同一请求重试时也会报告失败，主会话仍持有写锁，故只记诊断
    state.status = "failed";
    state.failures = Math.min(state.failures + 1, MAX_RECOVERY_FAILURES);
    state.lastError = input.error!;
    state.attemptNumber = input.attempt_number ?? null;
    writeFileAtomic(path, JSON.stringify(state), 0o600);
}
