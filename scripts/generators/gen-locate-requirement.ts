/**
 * @fileoverview 定位需求的共享步骤:单独跑某下游 skill 时,从堆积的需求里确定要处理哪个。
 * 需求可堆积(plan 多次产出),所以 review/autoplan/scenarios 单独跑都要先"定位",不能凭空假设 req。
 * 四处统一同一套:给 id 直接用 / 给关键词过滤 / 都没给列全部选 / 空则回 /plan。
 */

/** 单一文案,四个下游 skill 共用(被 autoplan 派发的 review 跳过本步,直接收 req)。 */
export function genLocateRequirement(): string {
  return `**Locate the requirement.** Requirements pile up (plan can run many times),
so pin down which one this run is for:
- Dispatched (review called by /autoplan): the requirement id is handed to you — use it.
- A requirement id was given → use it directly.
- A keyword was given (title / branch / id fragment) →
  \`bun \${CLAUDE_PLUGIN_ROOT}/bin/plan.ts list <slug> <keyword>\` → JSON.
- Nothing given →
  \`bun \${CLAUDE_PLUGIN_ROOT}/bin/plan.ts list <slug>\` → JSON (all piled-up requirements).
Then:
- Empty → STOP. "No matching requirement. Run /plan first."
- Exactly one → use it. State "Working on: <req-id> — <title>".
- Multiple → list them (id · type · title · which artifacts exist) and ask the user
  via AskUserQuestion to pick (reply with number or id).`;
}
