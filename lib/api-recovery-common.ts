/**
 * @fileoverview 提供各宿主共用的中断恢复开关、提示和等待时间
 */
import {getConfigValue} from "../bin/parax-config.ts";

// 编排器传给受管进程的任务标识变量名
export const SUPERVISED_JOB_ID_ENV = "PARAX_SUPERVISED_JOB_ID";
// 单个会话允许的失败次数
export const MAX_RECOVERY_FAILURES = 3;
// 恢复提示
export const RECOVERY_PROMPT = "Continue the interrupted ParaX workflow after the transient API failure. Read the current repository, artifacts, transcript context, and external state before acting. Do not repeat completed commits, pushes, releases, upgrades, writes, or reports. Preserve every user decision and permission boundary. If a new user answer, approval, or permission is required, stop and report exactly what is needed.";

/**
 * 判断当前会话是否由编排器接管恢复
 * @param env 进程环境变量
 */
export function isSupervisedSession(env: Readonly<NodeJS.ProcessEnv> = process.env): boolean {
    return Boolean(env[SUPERVISED_JOB_ID_ENV]?.trim());
}

/**
 * 读取恢复功能开关
 * @param env 路径环境变量
 * @returns 是否明确开启
 */
export function isApiRecoveryEnabled(env: Readonly<NodeJS.ProcessEnv> = process.env): boolean {
    try {
        return getConfigValue("claude_api_recovery", env) === "true";
    } catch {
        return false;
    }
}

/**
 * 解析恢复等待时间
 * @param failure 失败次数
 * @param env 运行环境
 * @returns 等待毫秒数
 */
export function recoveryDelayMs(failure: number, env: Readonly<NodeJS.ProcessEnv> = process.env): number {
    const configured = env.PARAX_CLAUDE_RECOVERY_DELAYS_MS
        ?.split(",")
        .map((value) => Number.parseInt(value.trim(), 10))
        .filter((value) => Number.isInteger(value) && value >= 0);
    const delays = configured?.length ? configured : [5_000, 20_000, 60_000];
    return delays[Math.min(Math.max(1, failure), delays.length) - 1]!;
}

/**
 * 识别限流、过载和服务端瞬时错误
 * @param message 宿主返回的错误消息
 */
export function isTransientApiErrorMessage(message: unknown): boolean {
    return typeof message === "string" && (
        /\b(?:rate[ _-]limit(?:ed)?|overloaded|server[ _-]error)\b/i.test(message)
        || /(?:^|\bHTTP(?:\/[\d.]+)?\s+|\bstatus[: ]+)(?:429|500|502|503|504|529)\b/i.test(message)
    );
}
