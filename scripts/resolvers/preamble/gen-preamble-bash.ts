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
  echo "PARAX_RUNTIME: unavailable (${runtimeRootVar}/bin not found). Reinstall or repair the ParaX runtime; preamble degraded, continue the user's task."
  exit 0
fi

if ! SLUG=$(bun "${binDir}parax-slug.ts"); then
  echo "ERROR: unable to derive the ParaX project slug."
  exit 1
fi
if [ -z "$SLUG" ]; then
  echo "ERROR: ParaX returned an empty project slug."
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
_EXPLAIN_LEVEL_SET=""
if _EXPLAIN_LEVEL=$(bun "${binDir}parax-config.ts" get explain_level); then
  _EXPLAIN_LEVEL_SET=$(bun "${binDir}parax-config.ts" is-set explain_level) || _EXPLAIN_LEVEL_SET=""
else
  _EXPLAIN_LEVEL="default"
fi
if [ "$_EXPLAIN_LEVEL" != "default" ] && [ "$_EXPLAIN_LEVEL" != "terse" ]; then
  _EXPLAIN_LEVEL="default"
fi
echo "EXPLAIN_LEVEL: $_EXPLAIN_LEVEL"
_STATE_ROOT="\${PARAX_STATE_ROOT:-$HOME/.parax}"
_EXPLAIN_PROMPTED=$([ -f "$_STATE_ROOT/.explain-prompted" ] && echo "yes" || echo "no")
case "$_EXPLAIN_LEVEL_SET" in true|false) ;; *) _EXPLAIN_LEVEL_SET="" ;; esac
echo "EXPLAIN_PROMPTED: $_EXPLAIN_PROMPTED"
echo "EXPLAIN_LEVEL_SET: $_EXPLAIN_LEVEL_SET"
_QUESTION_TUNING=$(bun "${binDir}parax-config.ts" get question_tuning 2>/dev/null || echo "false")
echo "QUESTION_TUNING: $_QUESTION_TUNING"

_BRANCH=$(git branch --show-current 2>/dev/null || echo "unknown")
_BRANCH="\${_BRANCH:-unknown}"
echo "BRANCH: $_BRANCH"

_SESSION_KIND=$(bun "${binDir}parax-session-kind.ts" 2>/dev/null || echo "interactive")
case "$_SESSION_KIND" in spawned|interactive) ;; *) _SESSION_KIND="interactive" ;; esac
echo "SESSION_KIND: $_SESSION_KIND"

_ACTIVATED=$([ -f "$_STATE_ROOT/.activated" ] && echo "yes" || echo "no")
_FIRST_LOOP_SHOWN=$([ -f "$_STATE_ROOT/.first-loop-tip-shown" ] && echo "yes" || echo "no")
echo "ACTIVATED: $_ACTIVATED"
echo "FIRST_LOOP_SHOWN: $_FIRST_LOOP_SHOWN"
_FIRST_TASK=""
if [ "$_ACTIVATED" = "no" ]; then
  _FIRST_TASK=$(bun "${binDir}parax-first-task-detect.ts" 2>/dev/null || true)
fi
echo "FIRST_TASK: $_FIRST_TASK"
if [ "$_ACTIVATED" = "no" ]; then
  mkdir -p "$_STATE_ROOT" 2>/dev/null && touch "$_STATE_ROOT/.activated" 2>/dev/null || true
elif [ "$_FIRST_LOOP_SHOWN" = "no" ]; then
  mkdir -p "$_STATE_ROOT" 2>/dev/null && touch "$_STATE_ROOT/.first-loop-tip-shown" 2>/dev/null || true
fi

_UPGRADE_LINE=$(bun "${binDir}parax-upgrade-check.ts" 2>/dev/null || true)
if [ -n "$_UPGRADE_LINE" ]; then echo "$_UPGRADE_LINE"; fi

if _LEARN_STATS=$(bun "${binDir}parax-learning.ts" stats 2>&1); then
  _LEARN_COUNT=$(printf '%s' "$_LEARN_STATS" | sed -n 's/.*"rawCount":\\([0-9][0-9]*\\).*/\\1/p')
  echo "LEARNINGS: $_LEARN_COUNT"
  if [ "$_LEARN_COUNT" -gt 5 ] 2>/dev/null; then
    if _LEARN_TOP=$(bun "${binDir}parax-learning.ts" search --limit 3 2>&1); then
      echo "$_LEARN_TOP"
    else
      echo "LEARNINGS: search error $_LEARN_TOP"
    fi
  fi
else
  echo "LEARNINGS: error $_LEARN_STATS"
fi
\`\`\`

**Degraded mode:** if the preamble prints \`PARAX_RUNTIME: unavailable\`, the runtime is missing and no other status value was printed. Apply the safe defaults: treat \`SESSION_KIND\` as \`interactive\`, skip the one-time prompts (their markers were not written, so they wait for the next healthy run), tell the user to reinstall or repair the ParaX runtime, and continue the user's task.

If the preamble prints \`ERROR:\` and exits, report the exact stdout and stderr. Keep the remaining startup commands stopped. Treat \`SESSION_KIND\` as \`interactive\` and skip one-time prompts. Stop Skill steps that depend on unavailable ParaX state or startup values that were not obtained, and continue independently useful work within the user's request and existing authorization.

Report any preference read errors shown on stderr. If \`ROUTING_DECLINED\` is blank, skip the routing question for this run. If \`EXPLAIN_LEVEL_SET\` is blank, skip the question about how much detail the user wants. Continue independent work. Other checks use the defaults shown in the script and continue.`;
}
