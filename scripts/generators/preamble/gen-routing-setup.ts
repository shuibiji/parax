/**
 * @fileoverview preamble 段:首跑路由注入(TIER2 管线成员+)。
 * 首次会话把路由块写入项目 CLAUDE.md;已注入或用户已拒绝则静默跳过。
 */
import { ROUTING_PHASES } from "../../../lib/skill-roster.ts";

export function genPreambleRoutingSetup(_tier: number): string {
  const routingRules = ROUTING_PHASES.map(
    (skill) => `- ${skill} → invoke /strictest-father:${skill}`,
  ).join("\n");
  return `## Routing Setup

First run, once per project: if the project root CLAUDE.md has no
\`## Skill routing\` section AND no marker file at
\`~/.strictest-father/projects/{slug}/routing-declined\` exists, offer
(AskUserQuestion) to add the routing block.

- Accept → append the block below to \`./CLAUDE.md\` (optionally git add + commit).
- Decline → \`touch ~/.strictest-father/projects/{slug}/routing-declined\`.

Skip silently if already present or declined.

The routing block to append:

\`\`\`markdown
## Skill routing

When the user's intent matches a phase below, invoke the matching strictest-father skill.

Routing rules:
${routingRules}
\`\`\``;
}
