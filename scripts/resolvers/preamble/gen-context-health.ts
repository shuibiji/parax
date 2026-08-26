/**
 * @fileoverview 构建前言中的长会话进度与停机规则
 */
/**
 * 生成前言阶段的长会话进度与停机规则
 *
 * 由 design-review plan-case ship codex qa qa-only design-consultation autoplan plan-tune plan
 * plan-review review plan-eng-review design-shotgun codegraph plan-design-review design-html 和 implement Skills 消费
 * @returns 长会话进度总结与停止空转的规则
 */
export function genContextHealth(): string {
    return `## Context Health (soft directive)

During long-running skill sessions, periodically write a brief \`[PROGRESS]\` summary: done, next, surprises.

If you are looping on the same diagnostic, same file, or failed fix variants, STOP and reassess. Consider escalation. Progress summaries must NEVER mutate git state.`;
}