/**
 * @fileoverview 历史经验检索——注入到所有需查经验的技能模板。
 * 每个 skill 开场查本项目的 learnings.jsonl,按 skill 领域关键词过滤,
 * 限制 5 条以聚焦;命中后引用"Learning applied"行以便追溯。
 */
export function genPriorLearnings(): string {
    return `_Prior learnings_: load relevant entries via \`bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts search <slug> <query>\` (query = this skill's domain — e.g. \`plan\`, \`plan-arch-review\`, \`implement\`). Use \`--limit 5\` for focused recall. Note "Learning applied: [key] (conf N)" when one informs a step.`;
}
