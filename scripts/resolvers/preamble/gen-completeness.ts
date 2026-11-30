/**
 * @fileoverview 生成二级前言的任务范围和测试覆盖要求
 */

/**
 * 生成约定范围内的完整度要求
 * @returns 完整度指引
 */
export function genCompleteness(): string {
    return `## Completeness

Use the simplest solution that covers every confirmed behavior, edge case, and error path within the agreed scope, and test them all. Skip checks and fallbacks for imagined failures. Report out-of-scope work, such as a rewrite or migration, without implementing it.`;
}
