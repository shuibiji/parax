/**
 * @fileoverview 构建项目首次运行时的 Skill 路由提议
 */

// 用户意图与实际安装 Skill 的路由关系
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
 * 生成前言阶段的项目路由提议
 *
 * 由 autoplan codegraph codex design-consultation design-html design-review design-shotgun
 * implement learn parax-upgrade plan plan-case plan-design-review plan-eng-review plan-review
 * plan-tune qa qa-only review 和 ship Skills 消费
 * @param _tier 前言层级
 * @param binDir ParaX 命令目录表达式
 * @returns 路由提议和写入规则
 */
export function genRoutingInjection(_tier: number, binDir: string): string {
    const routingRules = ROUTING_RULES.map(
        ([intent, skill]) => `- ${intent} → invoke /parax-${skill}`,
    ).join("\n");
    return `## Routing Setup

If \`SESSION_KIND\` is \`spawned\` or \`headless\`, skip this section silently.

If \`HAS_ROUTING\` is \`no\` AND \`ROUTING_DECLINED\` is \`false\`:
Check if a CLAUDE.md file exists in the project root. If it does not exist, create it.

Use AskUserQuestion:

> parax works best when your project's CLAUDE.md includes skill routing rules.

Options:
- A) Add routing rules to CLAUDE.md (recommended)
- B) No thanks, I'll invoke skills manually

If A: Append this section to the end of CLAUDE.md:

\`\`\`markdown
## Skill routing

When the user's request matches an available skill, ALWAYS invoke the exact named parax skill using the Skill tool as your FIRST action. Do NOT answer directly, do NOT use other tools first, and do NOT substitute a similarly named built-in skill.

Key routing rules:
${routingRules}
\`\`\`

Then commit the change: \`git add CLAUDE.md && git commit -m "chore: add parax skill routing rules to CLAUDE.md"\`

If B: run \`bun ${binDir}parax-config.ts set routing_declined true\` and say they can re-enable with \`bun ${binDir}parax-config.ts set routing_declined false\`.

This only happens once. Skip if \`HAS_ROUTING\` is \`yes\` or \`ROUTING_DECLINED\` is \`true\`.`;
}
