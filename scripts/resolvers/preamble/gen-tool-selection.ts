/**
 * @fileoverview 构建前言中的通用工具选择顺序
 */

/**
 * 生成前言阶段的通用工具选择规则
 *
 * 由所有带 PREAMBLE 的 Skills 消费，用于按合适性和可用性在 ParaX 集成、
 * 用户集成和 Agent 自身能力之间选择
 * @returns 不绑定具体工具名称的选择规则
 */
export function genToolSelection(): string {
    return `## Tool Selection

Choose the highest suitable available layer separately for each step:

1. When a suitable ParaX-integrated third-party capability is available, use it.
2. Otherwise, when another suitable third-party capability connected by the user or the current
   session is available, use it. This includes MCP, plugins, and future integrations.
3. Otherwise, fall back to the agent's native capabilities.

Suitability comes before priority. Skip a higher layer when it is unavailable, does not fit the
step, returns stale or incomplete results, or fails. Do not force a named tool merely because it is
integrated. Reassess the choice at each step instead of keeping one tool for the whole task.

This hierarchy is not a fixed tool list. New integrations enter the matching layer without changing
this rule. A tool listed in Skill frontmatter is preauthorized for that invocation. Preauthorization
does not make it suitable or make unlisted capabilities unavailable.`;
}
