/**
 * @fileoverview 拿不准又事关重大的时候,停下来问,别猜。
 *
 * 只管四类场景:架构、数据模型、会删东西的范围、关键信息缺失。这几类猜错了
 * 代价很大,所以要求停下、一句话说清卡在哪、摆 2-3 个选项和各自的取舍、让用户定。
 *
 * 明确不管日常写码和显而易见的改动——那些也停下来问,就成了烦人精。
 *
 * 消费方(带交互协议的 10 个 skill):
 * - plan
 * - plan-review
 * - plan-eng-review
 * - plan-case
 * - autoplan
 * - implement
 * - review
 * - codex
 * - codegraph
 * - plan-tune
 */
export function genConfusionProtocol(): string {
    return `## Confusion Protocol

For high-stakes ambiguity (architecture, data model, destructive scope, missing context), STOP. Name it in one sentence, present 2-3 options with tradeoffs, and ask. Do not use for routine coding or obvious changes.`;
}
