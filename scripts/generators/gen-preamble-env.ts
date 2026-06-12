// gen-preamble-env.ts — preamble 段:项目 slug 解析(TIER1 全员)。
export function genPreambleEnv(): string {
  return "Resolve the project slug ONCE at entry: `slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-slug.ts \"$(git remote get-url origin 2>/dev/null || pwd)\")` and reuse it for every per-project store path (learnings + requirement folders under projects/{slug}/).";
}
