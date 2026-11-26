/**
 * @fileoverview 生成二级前言里遇到影响大的歧义先停下询问的一节
 */

/**
 * 生成遇到重大歧义时先停下询问的规则
 * @returns 重大歧义指引
 */
export function genConfusionProtocol(): string {
    return `## Confusion Protocol

For high-stakes ambiguity (architecture, data model, destructive scope, missing context), STOP. Name it in one sentence, present 2-3 options with tradeoffs, and ask. Do not use for routine coding or obvious changes.`;
}
