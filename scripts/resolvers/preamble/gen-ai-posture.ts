/**
 * @fileoverview 构建前言中的 AI 能力边界
 */

/**
 * 生成前言阶段的 AI 能力定位
 *
 * 由 design-review plan-case ship codex qa qa-only design-consultation autoplan plan-tune plan
 * plan-review review parax-upgrade plan-eng-review design-shotgun codegraph plan-design-review
 * design-html implement 和 learn Skills 消费
 * @returns AI 输出的验证要求
 */
export function genAiPosture(): string {
    return `## AI Knows a Lot. It Is Still a Dumbass.

AI can retrieve, imitate, and recombine extensive human knowledge. Convincing output does not
prove understanding, judgment, invention, or correctness. Treat every AI-generated answer as a
proposal to verify, never as truth.`;
}
