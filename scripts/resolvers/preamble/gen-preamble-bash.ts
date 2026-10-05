/**
 * @fileoverview 构建 Skill 前言最先执行的环境探测脚本
 */

/**
 * 生成前言阶段的环境和会话状态探测脚本
 *
 * 由 autoplan codegraph codex design-consultation design-html design-review design-shotgun
 * implement learn upgrade plan plan-case plan-design-review plan-eng-review plan-review
 * plan-tune qa qa-only review 和 ship Skills 消费
 * @param runtimeRootVar ParaX 运行时根表达式
 * @param binDir ParaX 命令目录表达式
 * @param hostName 目标宿主名称
 * @returns 前言环境探测脚本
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
  echo "ERROR: parax runtime not installed. ${runtimeRootVar}/bin not found."
  exit 1
fi

if ! SLUG=$(bun ${binDir}parax-slug.ts); then
  echo "ERROR: unable to derive the ParaX project slug."
  exit 1
fi
if [ -z "$SLUG" ]; then
  echo "ERROR: ParaX returned an empty project slug."
  exit 1
fi
echo "SLUG: $SLUG"

# Project git root: subagents must receive this as their cwd.
REPO_ROOT=$(git rev-parse --show-toplevel 2>/dev/null || pwd)
echo "REPO_ROOT: $REPO_ROOT"

ROUTING_STATE=$(bun ${binDir}parax-routing-write.ts status --host ${host} --project-root "$REPO_ROOT")
ROUTING_STATUS=$?
if [ "$ROUTING_STATUS" -eq 0 ]; then
  HAS_ROUTING="yes"
elif [ "$ROUTING_STATUS" -eq 3 ]; then
  HAS_ROUTING="no"
else
  HAS_ROUTING="error"
fi
ROUTING_DECLINED=$(bun ${binDir}parax-config.ts get routing_declined 2>/dev/null || echo "false")
echo "HAS_ROUTING: $HAS_ROUTING"
echo "ROUTING_STATUS: $ROUTING_STATE"
echo "ROUTING_DECLINED: $ROUTING_DECLINED"
_EXPLAIN_LEVEL=$(bun ${binDir}parax-config.ts get explain_level 2>/dev/null || echo "default")
if [ "$_EXPLAIN_LEVEL" != "default" ] && [ "$_EXPLAIN_LEVEL" != "terse" ]; then _EXPLAIN_LEVEL="default"; fi
echo "EXPLAIN_LEVEL: $_EXPLAIN_LEVEL"
# Two signals drive the explain-level prompt: whether we already asked (marker file)
# and whether the user ever set it explicitly (is-set). A plain get falls back to the default
# and so cannot tell "unset" from "set to default" — the guidance section needs is-set.
_EXPLAIN_PROMPTED=$([ -f "\${PARAX_STATE_ROOT:-$HOME/.parax}/.explain-prompted" ] && echo "yes" || echo "no")
_EXPLAIN_LEVEL_SET=$(bun ${binDir}parax-config.ts is-set explain_level 2>/dev/null || echo "false")
case "$_EXPLAIN_LEVEL_SET" in true|false) ;; *) _EXPLAIN_LEVEL_SET="false" ;; esac
echo "EXPLAIN_PROMPTED: $_EXPLAIN_PROMPTED"
echo "EXPLAIN_LEVEL_SET: $_EXPLAIN_LEVEL_SET"
_QUESTION_TUNING=$(bun ${binDir}parax-config.ts get question_tuning 2>/dev/null || echo "false")
echo "QUESTION_TUNING: $_QUESTION_TUNING"

_BRANCH=$(git branch --show-current 2>/dev/null || echo "unknown")
echo "BRANCH: $_BRANCH"

_SESSION_KIND=$(bun ${binDir}parax-session-kind.ts 2>/dev/null || echo "interactive")
case "$_SESSION_KIND" in spawned|headless|interactive) ;; *) _SESSION_KIND="interactive" ;; esac
echo "SESSION_KIND: $_SESSION_KIND"

_ACTIVATED=$([ -f "\${PARAX_STATE_ROOT:-$HOME/.parax}/.activated" ] && echo "yes" || echo "no")
_FIRST_LOOP_SHOWN=$([ -f "\${PARAX_STATE_ROOT:-$HOME/.parax}/.first-loop-tip-shown" ] && echo "yes" || echo "no")
echo "ACTIVATED: $_ACTIVATED"
echo "FIRST_LOOP_SHOWN: $_FIRST_LOOP_SHOWN"
# First-run project detection: run the detector ONLY on the first-ever skill run
# (ACTIVATED=no, interactive) so it stays off the hot path for every run after.
_FIRST_TASK=""
if [ "$_ACTIVATED" = "no" ] && [ "$_SESSION_KIND" != "headless" ]; then
  _FIRST_TASK=$(bun ${binDir}parax-first-task-detect.ts 2>/dev/null || true)
fi
echo "FIRST_TASK: $_FIRST_TASK"

_UPGRADE_LINE=$(bun ${binDir}parax-upgrade-check.ts 2>/dev/null || true)
if [ -n "$_UPGRADE_LINE" ]; then echo "$_UPGRADE_LINE"; fi

# Plan-mode detection: Claude Code exposes plan mode via system reminders;
# we detect best-effort from CLAUDE_PLAN_FILE (set by the harness when plan
# mode is active) and fall back to inactive — the safe default.
if [ -n "\${CLAUDE_PLAN_FILE:-}\${PARAX_PLAN_MODE_FORCE:-}" ]; then
  export PARAX_PLAN_MODE="active"
elif [ "\${PARAX_PLAN_MODE:-}" = "active" ]; then
  export PARAX_PLAN_MODE="active"
else
  export PARAX_PLAN_MODE="inactive"
fi
echo "PARAX_PLAN_MODE: $PARAX_PLAN_MODE"
\`\`\``;
}
