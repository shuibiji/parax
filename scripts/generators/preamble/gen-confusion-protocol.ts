/**
 * @fileoverview preamble 段:混淆协议(TIER2 管线成员+)。
 * 高歧义场景下停止猜测,呈现选项供用户决定。
 */
export function genConfusionProtocol(): string {
    return `## Confusion Protocol

For high-stakes ambiguity (architecture, data model, destructive scope, missing context), STOP. Name it in one sentence, present 2-3 options with tradeoffs, and ask. Do not use for routine coding or obvious changes.`;
}
