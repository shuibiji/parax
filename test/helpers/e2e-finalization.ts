/**
 * @fileoverview 合并测试主体和最终清理检查产生的失败
 */

/**
 * 保留最早出现的测试失败
 * @param failure 测试主体失败
 * @param checks 最终检查
 * @returns 原失败或最终检查失败
 */
export function captureFinalizationFailure(
    failure: unknown,
    checks: () => void,
): unknown {
    try {
        checks();
        return failure;
    } catch (error) {
        return failure ?? error;
    }
}
