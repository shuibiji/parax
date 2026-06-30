/**
 * @fileoverview preamble 段:上下文健康(TIER2 管线成员+)。
 * 防死循环:长会话反复横跳时自检,progress 不碰 git。
 */
export function genContextHealth(): string {
    return `## Context Health

During long-running skill sessions, periodically write a brief \`[PROGRESS]\` summary:
done, remaining, unexpected findings.

If you are looping on the same diagnostic, same file, or the same failed approach,
STOP and reassess. Progress summaries must NEVER mutate git state.`;
}