/**
 * @fileoverview preamble 段:上下文健康(TIER2 管线成员+)。
 * 防死循环:长会话反复横跳时自检,打转时提示走升级上报
 * (落点=完成状态协议的 Escalate 规则),progress 不碰 git。
 */
export function genContextHealth(): string {
    return `## Context Health (soft directive)

During long-running skill sessions, periodically write a brief \`[PROGRESS]\` summary: done, next, surprises.

If you are looping on the same diagnostic, same file, or failed fix variants, STOP and reassess. Consider escalation. Progress summaries must NEVER mutate git state.`;
}