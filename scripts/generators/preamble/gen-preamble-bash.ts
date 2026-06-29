/**
 * @fileoverview preamble 段:启动 bash 块(TIER1 全员底座)。
 * 每次 skill 启动时运行一次,计算项目身份 + 路由状态,
 * echo 到 stdout 供 LLM 读取后续 preamble 段时引用。
 */
export function genPreambleBash(): string {
  return `## Preamble (run first)

\`\`\`bash
# 插件自检
if [ ! -d "\${CLAUDE_PLUGIN_ROOT}/bin" ]; then
  echo "ERROR: parax plugin not installed. \${CLAUDE_PLUGIN_ROOT}/bin not found."
fi

# 项目 slug(跨 session 稳定键)
SLUG=$(bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)" 2>/dev/null || echo "unknown")
echo "SLUG: $SLUG"

# 路由注入状态
HAS_ROUTING="no"
if [ -f CLAUDE.md ] && grep -q "## Skill routing" CLAUDE.md 2>/dev/null; then
  HAS_ROUTING="yes"
fi
ROUTING_DECLINED="false"
if [ -f "$HOME/.parax/projects/$SLUG/routing-declined" ]; then
  ROUTING_DECLINED="true"
fi
echo "HAS_ROUTING: $HAS_ROUTING"
echo "ROUTING_DECLINED: $ROUTING_DECLINED"

# session 标记(用于统计并发会话数)
mkdir -p ~/.parax/sessions
touch ~/.parax/sessions/"$PPID"
\`\`\``;
}
