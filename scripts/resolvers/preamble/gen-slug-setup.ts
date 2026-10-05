/**
 * @fileoverview 构建前言中的项目标识使用规则
 */
/**
 * 生成前言阶段的项目标识使用规则
 *
 * 由 design-review plan-case ship codex qa qa-only design-consultation autoplan plan-tune plan
 * plan-review review upgrade plan-eng-review design-shotgun codegraph plan-design-review
 * design-html implement 和 learn Skills 消费
 * @returns 项目标识与项目状态路径的使用规则
 */
export function genSlugSetup(): string {
    return `Preamble bash has verified the plugin and set \`$SLUG\` (project slug).
Use \`$SLUG\` for all per-project store paths: \`\${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG/\`.`;
}
