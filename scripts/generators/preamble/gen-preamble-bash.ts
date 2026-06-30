/**
 * @fileoverview preamble 段:启动 bash 块(TIER1 全员底座)。
 * 每次 skill 启动时运行一次,计算项目身份 + 路由状态,
 * echo 到 stdout 供 LLM 读取后续 preamble 段时引用。
 * @param pluginRootVar CLAUDE_PLUGIN_ROOT 的值(BuildContext 注入),避免在生成器里硬编码变量名
 * @param binDir bin/ 目录路径前缀(BuildContext 注入),避免在 bash 里手拼 /bin/
 */
export function genPreambleBash(pluginRootVar: string, binDir: string): string {
  return `## Preamble (run first)

\`\`\`bash
# 插件自检
if [ ! -d "${pluginRootVar}/bin" ]; then
  echo "ERROR: parax plugin not installed. ${pluginRootVar}/bin not found."
fi

# 项目 slug(跨 session 稳定键)
SLUG=$(bun ${binDir}parax-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)" 2>/dev/null || echo "unknown")
echo "SLUG: $SLUG"

# per-project 存储根:routing-declined / deferred.md / plan 文件等都落在此,
# 后续步骤用裸 touch/重定向写入,先建好父目录,避免首次运行(目录尚不存在)写入即崩
mkdir -p ~/.parax/projects/"$SLUG"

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
_EXPLAIN_LEVEL=$(bun ${binDir}parax-config.ts get explain_level 2>/dev/null || echo "default")
if [ "$_EXPLAIN_LEVEL" != "default" ] && [ "$_EXPLAIN_LEVEL" != "terse" ]; then _EXPLAIN_LEVEL="default"; fi
echo "EXPLAIN_LEVEL: $_EXPLAIN_LEVEL"

# 项目 git 根目录:子代理派发时必须传这个——否则子代理 cwd 可能是
# 插件仓库而非目标项目,plan 里相对路径引用的代码文件就无法解析
REPO_ROOT=$(git rev-parse --show-toplevel 2>/dev/null || echo "")
# stderr 已在 rev-parse 里吞掉,但某些 git 版本仍可能漏:fatal 信息无伤大雅
echo "REPO_ROOT: $REPO_ROOT"

# session 标记(用于统计并发会话数)
mkdir -p ~/.parax/sessions
touch ~/.parax/sessions/"$PPID"
\`\`\``;
}
