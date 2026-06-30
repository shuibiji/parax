/**
 * @fileoverview preamble 段:混淆协议(TIER2 管线成员+)。
 * 高歧义场景下停止猜测,呈现选项供用户决定。
 */
export function genConfusionProtocol(): string {
    return `## Confusion Protocol

For high-stakes ambiguity — architecture choices, data model decisions,
destructive operation scope, missing critical context — STOP. Name the
ambiguity in one sentence, present 2-3 concrete options with their
tradeoffs, and ask the user to decide.

Do NOT use for routine coding or obviously clear changes.`;
}
