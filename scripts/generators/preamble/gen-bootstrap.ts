/**
 * @fileoverview preamble 段:插件启动自检 + 项目 slug 解析(TIER1 全员底座)。
 * 一次注入搞定所有基础设施,不拆成多余文件。
 * 两个内容都是无条件注入、无关 tier 的通用桩,合在一起减少碎片。
 */
export function genPreambleBootstrap(): string {
  return `Self-check: verify \`\${CLAUDE_PLUGIN_ROOT}\` exists and contains a \`bin/\` directory.
If not → stop. "Plugin not installed."
Resolve the project slug ONCE at entry:
\`slug=$(bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")\`
and reuse it for every per-project store path: learnings + plan/case/review files
(flat) under \`~/.parax/projects/{slug}/\`. The slug is the stable key across sessions.`;
}
