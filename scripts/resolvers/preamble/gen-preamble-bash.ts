/**
 * @fileoverview 开场白最前面那个 bash 块:每次 skill 启动跑一次,把环境情况打出来。
 *
 * 后面每一段开场白都要看情况办事——要不要问详略偏好、要不要提议写路由、
 * 要不要提醒升级、存档该往哪个目录写。这些情况得先探出来。与其每段各探一遍,
 * 不如开头一次性全探完、echo 出来,后面的段直接读这些行。
 *
 * 探这些:运行根是否可用、项目标识(SLUG,决定存档路径)、这项目的 CLAUDE.md 里
 * 写没写路由、用户是不是拒绝过路由、回答详略偏好、有没有问过详略、提问调优
 * 开没开、会话是有人看着还是无人值守、版本有没有更新、是不是第一次跑。
 *
 * 详略那里探了两个信号看着重复,其实不是:一个是"问过没有"(靠标记文件),
 * 一个是"用户显式设过没有"(靠 is-set)。因为读配置的 get 在没设过时会回落到
 * 默认值,光看 get 分不出"用户选了默认"和"压根没设过"——引导段要靠 is-set 才
 * 知道该不该问。
 *
 * 消费方(带开场白的 12 个 skill,全都有,排在开场白第一位):
 * - plan
 * - plan-review
 * - plan-eng-review
 * - plan-case
 * - autoplan
 * - implement
 * - review
 * - codex
 * - codegraph
 * - plan-tune
 * - learn
 * - parax-upgrade
 *
 * @param runtimeRootVar PARAX_ROOT 的值,避免在这里硬写变量名
 * @param binDir bin/ 目录的路径前缀,避免在 bash 里手拼路径
 */
export function genPreambleBash(runtimeRootVar: string, binDir: string): string {
    return `## Preamble (run first)

\`\`\`bash
if [ ! -d "${runtimeRootVar}/bin" ]; then
  echo "ERROR: parax runtime not installed. ${runtimeRootVar}/bin not found."
fi

SLUG=$(bun ${binDir}parax-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)" 2>/dev/null || echo "unknown")
echo "SLUG: $SLUG"

mkdir -p ~/.parax/projects/"$SLUG"

HAS_ROUTING="no"
if [ -f CLAUDE.md ] && grep -q "## Skill routing" CLAUDE.md 2>/dev/null; then
  HAS_ROUTING="yes"
fi
ROUTING_DECLINED=$(bun ${binDir}parax-config.ts get routing_declined 2>/dev/null || echo "false")
echo "HAS_ROUTING: $HAS_ROUTING"
echo "ROUTING_DECLINED: $ROUTING_DECLINED"
_EXPLAIN_LEVEL=$(bun ${binDir}parax-config.ts get explain_level 2>/dev/null || echo "default")
if [ "$_EXPLAIN_LEVEL" != "default" ] && [ "$_EXPLAIN_LEVEL" != "terse" ]; then _EXPLAIN_LEVEL="default"; fi
echo "EXPLAIN_LEVEL: $_EXPLAIN_LEVEL"
# Two signals drive the explain-level prompt: whether we already asked (marker file)
# and whether the user ever set it explicitly (is-set). A plain get falls back to the default
# and so cannot tell "unset" from "set to default" — the guidance section needs is-set.
_EXPLAIN_PROMPTED=$([ -f ~/.parax/.explain-prompted ] && echo "yes" || echo "no")
_EXPLAIN_LEVEL_SET=$(bun ${binDir}parax-config.ts is-set explain_level 2>/dev/null || echo "false")
case "$_EXPLAIN_LEVEL_SET" in true|false) ;; *) _EXPLAIN_LEVEL_SET="false" ;; esac
echo "EXPLAIN_PROMPTED: $_EXPLAIN_PROMPTED"
echo "EXPLAIN_LEVEL_SET: $_EXPLAIN_LEVEL_SET"
_QUESTION_TUNING=$(bun ${binDir}parax-config.ts get question_tuning 2>/dev/null || echo "false")
echo "QUESTION_TUNING: $_QUESTION_TUNING"

# Project git root: subagents must receive this as their cwd — otherwise they
# inherit the parax runtime as cwd and can't resolve relative paths in the plan.
REPO_ROOT=$(git rev-parse --show-toplevel 2>/dev/null || echo "")
echo "REPO_ROOT: $REPO_ROOT"

_BRANCH=$(git branch --show-current 2>/dev/null || echo "unknown")
echo "BRANCH: $_BRANCH"

_SESSION_KIND=$(bun ${binDir}parax-session-kind.ts 2>/dev/null || echo "interactive")
case "$_SESSION_KIND" in spawned|headless|interactive) ;; *) _SESSION_KIND="interactive" ;; esac
echo "SESSION_KIND: $_SESSION_KIND"

_ACTIVATED=$([ -f ~/.parax/.activated ] && echo "yes" || echo "no")
_FIRST_LOOP_SHOWN=$([ -f ~/.parax/.first-loop-tip-shown ] && echo "yes" || echo "no")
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
