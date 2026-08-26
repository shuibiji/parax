/**
 * @fileoverview 构建前言中的重大歧义停机规则
 */
/**
 * 生成前言阶段的重大歧义停机规则
 *
 * 由 design-review plan-case ship codex qa qa-only design-consultation autoplan plan-tune plan
 * plan-review review plan-eng-review design-shotgun codegraph plan-design-review design-html 和 implement Skills 消费
 * @returns 重大歧义的停机与询问规则
 */
export function genConfusionProtocol(): string {
    return `## Confusion Protocol

For high-stakes ambiguity (architecture, data model, destructive scope, missing context), STOP. Name it in one sentence, present 2-3 options with tradeoffs, and ask. Do not use for routine coding or obvious changes.`;
}
