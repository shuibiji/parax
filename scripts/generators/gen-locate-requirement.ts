/**
 * @fileoverview 定位需求的共享步骤:下游 skill 单独跑时,确定处理哪个需求。
 * 已放弃需求堆积——永远只认"最新那个"(夹名末段 datetime 最大),不按状态过滤、不读登记簿。
 * 该需求是否到了本 skill 该处理的阶段,由各 skill 自己的闸(phase-gate / git log)判,不在这里。
 */
export function genLocateRequirement(): string {
  return `**Locate the requirement.** Requirements are folders under the project; the
current one is simply the latest by datetime (no backlog, no status registry).
- Dispatched, or a requirement id was given → use it directly.
- Otherwise → \`bun \${CLAUDE_PLUGIN_ROOT}/bin/requirement.ts latest <slug>\`
  → prints the latest requirement id (empty = none yet).
  - Empty → STOP. "No requirement found — run /plan first."
  - Otherwise → use it. State "Working on: <req-id>".

Whether that requirement is at the right phase for THIS step is decided by this
skill's own gate below (not here).`;
}
