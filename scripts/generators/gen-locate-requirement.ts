/**
 * @fileoverview 定位需求的共享步骤:单独跑某下游 skill 时,从堆积的需求里确定要处理哪个。
 * 需求可堆积(plan 多次产出),所以 review/autoplan/scenarios/implement 单独跑都要先"定位",不能凭空假设 req。
 * 各 skill 该列的需求阶段不同:评审类列"有计划的",scenarios 列"评审过的",
 * implement 列"评审过但还没实现的"(做过的点名才续做)。
 */
import type { BuildContext } from "./index.ts";

/** 按 skill 输出"该列哪一批需求"的定位指引;非下游 skill 返回空串(不注入)。 */
export function genLocateRequirement(ctx: BuildContext): string {
  switch (ctx.skillName) {
    case "plan-review":
    case "eng-review":
    case "autoplan":
      // 有 plan 就能审:manifest 里有记录即至少到 plan;完结的(superseded/dropped)list 已默认隐藏。
      return locate("anything in the list (all of them have a plan and are ready to review)");
    case "scenarios":
      // 评审过才写用例:status 不是 `plan`(已离开规划态,进入了某种评审/之后)。
      return locate("`status` is NOT `plan` (i.e. already reviewed — an unreviewed one would just be blocked at the gate)");
    case "implement":
      // 评审过、还没实现的才默认列:plan 没评审挡掉,implement/review 做过的点名才续做,终态隐藏。
      return locate("`status` is one of `plan-review` / `eng-review` / `autoplan` / `scenarios` (reviewed but not yet implemented) — exclude `plan` (unreviewed); `implement` / `review` (already built) stay off the default list and are reachable only by naming the id to resume or redo");
    case "review":
      // 已实现、待终审的才默认列:status=`implement`;done 是终态已隐藏,未实现的还没代码可审。
      return locate("`status` is `implement` (built, awaiting code review) — others are either not yet built or already done (terminal, hidden)");
    default:
      return "";
  }
}

/** 拼一段定位文案:keep = 人话说明保留哪些(按 list 输出的 status 判)。 */
function locate(keep: string): string {
  return `**Locate the requirement.** Requirements pile up (plan runs many times), so
pin down which one this run is for. The list comes from the requirement manifest
(each entry: id · type · branch · title · status); completed/superseded ones are
already hidden by default.
- Dispatched (review called by /autoplan) or a requirement id was given → use it directly.
  If that id's status is terminal (\`superseded\` / \`dropped\`), warn
  "this requirement is <status> — proceed anyway?" and confirm before continuing.
- A keyword was given (title / branch / id fragment) →
  \`bun \${CLAUDE_PLUGIN_ROOT}/bin/manifest.ts list <slug> <keyword>\` → JSON.
- Nothing given →
  \`bun \${CLAUDE_PLUGIN_ROOT}/bin/manifest.ts list <slug>\` → JSON (all active requirements).

A non-zero exit from \`list\` is a real environment error, NOT "empty": the command
self-heals an empty/stale manifest and skips corrupt lines internally, so a non-zero
exit means something is genuinely wrong → STOP "Can't read the requirement manifest —
verify the project." Never treat it as "no requirements" (that wrongly routes to /plan).

From the JSON, keep ${keep}, then:
- None → STOP. "No matching requirement at this stage. Run the prior step first."
- Exactly one → use it. State "Working on: <req-id> — <title>".
- Multiple → list them (id · type · title · status) and ask the user
  via AskUserQuestion to pick (reply with number or id).`;
}
