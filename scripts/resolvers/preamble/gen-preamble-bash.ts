/**
 * @fileoverview 生成每个带前言的 Skill 最先执行的启动脚本
 */

/**
 * 生成读取运行环境并逐行打印状态值的启动脚本
 * @param runtimeRootVar ParaX 运行时目录表达式
 * @param binDir ParaX 命令目录表达式
 * @param hostName 目标宿主名称
 * @returns 启动脚本和报错后的处理说明
 */
export function genPreambleBash(
    runtimeRootVar: string,
    binDir: string,
    hostName = "claude",
): string {
    const host = hostName === "codex" ? "codex" : "claude";
    return `## Preamble (run first)

\`\`\`bash
if [ ! -d "${runtimeRootVar}/bin" ]; then
  echo "PARAX_RUNTIME: unavailable (${runtimeRootVar}/bin not found)"
  exit 0
fi

if ! SLUG=$(bun "${binDir}parax-slug.ts"); then
  echo "ERROR: unable to derive the ParaX project slug."
  exit 1
fi
echo "SLUG: $SLUG"

# Subagents must receive the project root as their working directory.
REPO_ROOT=$(git rev-parse --show-toplevel 2>/dev/null || pwd)
echo "REPO_ROOT: $REPO_ROOT"

ROUTING_STATE=$(bun "${binDir}parax-routing-write.ts" status --host ${host} --project-root "$REPO_ROOT" 2>&1)
ROUTING_STATUS=$?
if [ "$ROUTING_STATUS" -eq 0 ]; then
  HAS_ROUTING="yes"
elif [ "$ROUTING_STATUS" -eq 3 ]; then
  HAS_ROUTING="no"
else
  HAS_ROUTING="error"
fi
ROUTING_DECLINED=$(bun "${binDir}parax-config.ts" get routing_declined) || ROUTING_DECLINED=""
echo "HAS_ROUTING: $HAS_ROUTING"
echo "ROUTING_STATUS: $ROUTING_STATE"
echo "ROUTING_DECLINED: $ROUTING_DECLINED"

_BRANCH=$(git branch --show-current 2>/dev/null || echo "unknown")
_BRANCH="\${_BRANCH:-unknown}"
echo "BRANCH: $_BRANCH"

_SESSION_KIND=$(bun "${binDir}parax-session-kind.ts" 2>/dev/null || echo "interactive")
echo "SESSION_KIND: $_SESSION_KIND"

bun "${binDir}parax-upgrade-check.ts" 2>/dev/null || :

if _LEARN_STATS=$(bun "${binDir}parax-learning.ts" stats); then
  _LEARN_COUNT=$(printf '%s' "$_LEARN_STATS" | sed -n 's/.*"rawCount":\\([0-9][0-9]*\\).*/\\1/p')
  echo "LEARNINGS: $_LEARN_COUNT"
  if [ "$_LEARN_COUNT" -gt 5 ] && _LEARN_TOP=$(bun "${binDir}parax-learning.ts" search --limit 3); then
    printf '%s\\n' "$_LEARN_TOP"
  fi
fi
\`\`\`

If startup reports \`PARAX_RUNTIME: unavailable\`, use interactive mode. Skip upgrade and routing prompts, Context Recovery, and Prior Decisions. Tell the user how to repair or reinstall the runtime, then continue with authorized work that does not need it.

If startup exits with \`ERROR:\`, report its stdout and stderr. Use interactive mode, skip upgrade and routing prompts, and continue with authorized work that does not need the missing state.

Report routing preference read errors from stderr. If \`ROUTING_DECLINED\` is blank, skip the routing question for this run.`;
}
