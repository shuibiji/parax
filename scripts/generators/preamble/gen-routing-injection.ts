/**
 * @fileoverview preamble 段:首跑路由注入(TIER2 管线成员+)。
 * 首次会话把路由块写入项目 CLAUDE.md;已注入或用户已拒绝则静默跳过。
 * 拒绝记录在全局配置键 routing_declined:一次拒绝,所有项目不再问,
 * 用户可随时 set false 恢复询问。
 * @param binDir bin/ 目录路径前缀(BuildContext 注入),拼配置命令用
 */
const ROUTING_PHASES = ["plan", "autoplan", "plan-case", "implement", "review", "learn"] as const;

export function genRoutingInjection(_tier: number, binDir: string): string {
    const routingRules = ROUTING_PHASES.map(
        (skill) => `- ${skill} → invoke /parax:${skill}`,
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

When the user's intent matches a phase below, invoke the matching parax skill.

Routing rules:
${routingRules}
\`\`\`

Then commit the change: \`git add CLAUDE.md && git commit -m "chore: add parax skill routing rules to CLAUDE.md"\`

If B: run \`bun ${binDir}parax-config.ts set routing_declined true\` and say they can re-enable with \`bun ${binDir}parax-config.ts set routing_declined false\`.

This only happens once. Skip if \`HAS_ROUTING\` is \`yes\` or \`ROUTING_DECLINED\` is \`true\`.`;
}
