// gen-preamble-env.ts — preamble 段:项目 slug 解析(TIER1 全员)。
// gstack 对标:generate-preamble-bash(瘦身版——SF 无 config/session/repo-mode 层)。
export function genPreambleEnv(_tier: number): string {
  return `Resolve the project slug ONCE at entry:
\`slug=$(bun \${CLAUDE_PLUGIN_ROOT}/bin/sf-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")\`
and reuse it for every per-project store path: learnings + requirement folders
under \`~/.strictest-father/projects/{slug}/\`. The slug is the stable key across sessions.`;
}
