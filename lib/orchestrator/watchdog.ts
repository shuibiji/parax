/**
 * @fileoverview 根据受管调用的活动时间和外部信号决定是否停步
 */

interface WatchdogState {
    lastOutputAt: number;
    lastValidEventAt: number;
    hasActiveChildCommand: boolean;
    hardDeadlineAt: number;
}

/**
 * 判断停止原因，活跃命令只豁免空闲检查
 * @param state 本步的活动记录和固定截止时间
 * @param now 当前时间，单位为毫秒
 * @param idleMs 两类活动都停止后允许等待的毫秒数
 * @param signal 外部停止信号
 * @param gateSignal 人工关口信号
 */
export function checkWatchdog(state: WatchdogState, now: number, idleMs: number, signal?: AbortSignal, gateSignal?: AbortSignal) {
    if (signal?.aborted) {
        return "interrupted";
    }
    if (gateSignal?.aborted) {
        return "gate_pending";
    }
    const idle = now - Math.max(state.lastOutputAt, state.lastValidEventAt) >= idleMs;
    if (now >= state.hardDeadlineAt || (idle && !state.hasActiveChildCommand)) {
        return "timeout";
    }
    return null;
}
