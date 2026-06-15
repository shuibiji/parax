/**
 * @fileoverview 定位需求的共享步骤:单独跑某下游 skill 时,从堆积的需求里确定要处理哪个。
 * 需求可堆积(plan 多次产出),所以 review/autoplan/scenarios 单独跑都要先"定位",不能凭空假设 req。
 * 各 skill 该列的需求阶段不同:评审类列"有计划的"(hasPlan),scenarios 列"评审过的"(hasReview)。
 */
import type { BuildContext } from "./index.ts";

/** 按 skill 输出"该列哪一批需求"的定位指引;非下游 skill 返回空串(不注入)。 */
export function genLocateRequirement(ctx: BuildContext): string {
  switch (ctx.skillName) {
    case "plan-review":
    case "eng-review":
    case "autoplan":
      return locate("hasPlan", "have a plan.md (ready to review)");
    case "scenarios":
      return locate("hasReview", "have been reviewed (hasReview = true; an unreviewed one would just be blocked at the gate)");
    default:
      return "";
  }
}

/** 拼一段定位文案:filterField = list 里据以筛选的字段;desc = 人话说明筛什么。 */
function locate(filterField: string, desc: string): string {
  return `**Locate the requirement.** Requirements pile up (plan runs many times), so
pin down which one this run is for. List only the requirements that ${desc}:
- Dispatched (review called by /autoplan): the requirement id is handed to you — use it.
- A requirement id was given → use it directly.
- A keyword was given (title / branch / id fragment) →
  \`bun \${CLAUDE_PLUGIN_ROOT}/bin/plan.ts list <slug> <keyword>\` → JSON.
- Nothing given →
  \`bun \${CLAUDE_PLUGIN_ROOT}/bin/plan.ts list <slug>\` → JSON (all piled-up requirements).
From the JSON, keep only entries where \`${filterField}\` is true, then:
- None → STOP. "No matching requirement at this stage. Run the prior step first."
- Exactly one → use it. State "Working on: <req-id> — <title>".
- Multiple → list them (id · type · title · which artifacts exist) and ask the user
  via AskUserQuestion to pick (reply with number or id).`;
}
