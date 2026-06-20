/**
 * @fileoverview 定位计划的共享步骤:下游 skill 单独跑时,确定处理哪个计划。
 * 已放弃计划堆积——永远只认"最新那个"(夹名末段 datetime 最大),不按状态过滤、不读登记簿。
 * 该计划是否到了本 skill 该处理的阶段,由各 skill 自己判(如 implement 读 git log 认进度),不在这里。
 */
export function genLocatePlan(): string {
  return `**Locate the plan.** Plans are folders under the project; the
current one is simply the latest by datetime (no backlog, no status registry).
- Dispatched, or a plan id was given → use it directly.
- Otherwise → \`bun \${CLAUDE_PLUGIN_ROOT}/bin/plan.ts current <slug>\`
  → prints the latest plan id (empty = none yet).
  - Empty → STOP. "No plan found — run /plan first."
  - Otherwise → use it. State "Working on: <plan-id>".

Whether that plan is at the right phase for THIS step is decided by this
skill's own gate below (not here).`;
}
