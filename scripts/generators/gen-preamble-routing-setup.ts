// gen-preamble-routing-setup.ts — preamble 段:首跑路由注入(TIER2 管线成员+)。
// gstack 对标:generate-routing-injection(SF 版——首次会话把路由块写入项目 CLAUDE.md)。
export function genPreambleRoutingSetup(_tier: number): string {
  return `## Routing Setup

First run, once per project: if the project root CLAUDE.md has no
\`## Skill routing\` section AND no marker file at
\`~/.strictest-father/projects/{slug}/routing-declined\` exists, offer
(AskUserQuestion) to add the routing block.

- Accept → append the output of
  \`bun \${CLAUDE_PLUGIN_ROOT}/bin/sf-routing-block.ts\` to \`./CLAUDE.md\`
  (optionally git add + commit).
- Decline → \`touch ~/.strictest-father/projects/{slug}/routing-declined\`.

Skip silently if already present or declined.`;
}
