/**
 * @fileoverview 生成宿主使用的固定 Skill 路由规则
 */

/**
 * 路由规则支持的宿主
 */
export type RoutingHost = "claude" | "codex";

// 用户意图与公开 Skill 命令的路由关系
const ROUTING_RULES: readonly (readonly [intent: string, skill: string])[] = [
    ["New requirement / break down a feature", "plan"],
    ["Review a plan / full plan-review pipeline", "autoplan"],
    ["Acceptance cases / BDD scenarios for a plan", "plan-case"],
    ["Write the code / build it", "implement"],
    ["Code review / check my diff", "review"],
    ["Ship / deploy / open a PR", "ship"],
    ["Search or prune what past sessions recorded", "learn"],
];

/**
 * 在前言生成阶段构建宿主全局路由规则
 *
 * 由路由提议生成器和并发安全写入命令共同消费，确保展示内容与落盘内容一致
 * @param host 目标宿主
 * @returns 路由规则 Markdown
 */
export function routingBlockForHost(host: RoutingHost): string {
    const rules = ROUTING_RULES.map(([intent, skill]) => {
        const invocation = host === "codex" ? `$parax-${skill}` : `/parax:${skill}`;
        return `- ${intent} → invoke ${invocation}`;
    }).join("\n");
    return `## Skill routing

When the user's request matches an available skill, ALWAYS invoke the exact named parax skill using the Skill tool as your FIRST action. Do NOT answer directly, do NOT use other tools first, and do NOT substitute a similarly named built-in skill.

Key routing rules:
${rules}`;
}
