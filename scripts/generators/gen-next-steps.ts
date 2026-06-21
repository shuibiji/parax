/**
 * @fileoverview 出口"下一步"指引,跨阶段共享:跑完一步 → 动态列选项 → 建议 + 停。
 * 原则(对齐手动 opt-in 流水线):skill 跑完绝不自动调下一个,只呈现选项让用户点。
 * 选项随两件事变:① 当前 skill(plan / 评审 / autoplan)② 本次 diff 是否碰代码
 *   (来自 diff-scope.ts 的 scopes;出口处现读一次,不落盘)。
 */
import type { BuildContext } from "./index.ts";

/** 各 skill 的出口指引;未挂出口的 skill 返回空串(不注入)。 */
export function genNextSteps(ctx: BuildContext): string {
  switch (ctx.skillName) {
    case "plan":
      return PLAN_EXIT;
    case "plan-review":
      return PLAN_REVIEW_EXIT;
    case "eng-review":
      return ENG_REVIEW_EXIT;
    case "autoplan":
      return AUTOPLAN_EXIT;
    case "scenarios":
      return SCENARIOS_EXIT;
    case "implement":
      return IMPLEMENT_EXIT;
    default:
      return "";
  }
}

// 公共开场:出口先判项目类型,再按表给选项,全程"建议 + 停"。
const HEADER = `## Next Steps (suggest + stop — never auto-invoke)

Before presenting, read the output preference:
\`bun \${CLAUDE_PLUGIN_ROOT}/bin/config.ts get explain_level\` → \`default\` | \`terse\`
(terse = trim the prose to the bare options).

Read the change scope once: \`bun \${CLAUDE_PLUGIN_ROOT}/bin/diff-scope.ts\`
→ \`{stacks, scopes, diffLines, testFw}\`. Treat \`backend\` or \`frontend\` in
\`scopes\` as the code path; otherwise use the non-code path. \`stacks\` is project
context, not proof this diff changed code. Present the matching options via
AskUserQuestion, then STOP and let the user pick. Do NOT run the next skill yourself.`;

const PLAN_EXIT = `${HEADER}

plan.md is frozen. Offer:
- **code path**: 1) /autoplan — one-shot, runs every review (recommended) ·
  2) /plan-review — just the foundational review · 3) Not now — leave it; review later.
- **non-code path**: 1) /plan-review — foundational review (recommended) · 2) Not now.

"Not now" is a plain suggestion — nothing is recorded; the frozen plan.md just waits.`;

const PLAN_REVIEW_EXIT = `${HEADER}

This applies only when the user ran plan-review STANDALONE. When /autoplan dispatched
you, it owns the hand-off — just write your verdict file and return.

Standalone, by latest Verdict:
- **FAIL** (any type) → 1) Back to /plan (supersede — a new plan that
  replaces this one; the frozen plan.md is never edited) · 2) Re-review.
- **PASS / PASS_WITH_CONCERNS, code path** → 1) /autoplan — complete + summarize
  reviews (recommended) · 2) /eng-review — add the technical review if not run ·
  3) /scenarios — write the spec · 4) Re-review if still unsure.
- **PASS / PASS_WITH_CONCERNS, non-code path** → 1) /implement — produce the deliverable
  (no scenarios) · 2) Re-review · 3) Back to /plan (supersede).`;

// eng-review 自己的出口:不再自指 /eng-review(它刚跑完),按 verdict 指向真正的下一步。
const ENG_REVIEW_EXIT = `${HEADER}

This applies only when the user ran eng-review STANDALONE. When /autoplan dispatched
you, it owns the hand-off — just write your verdict file and return.

Standalone, by latest Verdict:
- **FAIL** → 1) Back to /plan (supersede — a new plan replaces this one; the frozen
  plan.md is never edited) · 2) Re-review after the plan is narrowed.
- **PASS (code path)** → 1) /autoplan — summarize plan-review + eng-review together
  (recommended) · 2) /scenarios — write the behaviour spec · 3) /plan-review — add the
  foundational review if not yet run · 4) Re-review if still unsure.`;

const AUTOPLAN_EXIT = `${HEADER}

By the summary Verdict:
- **FAIL** (any type) → Back to /plan (supersede — a fresh plan replaces this
  one; the frozen plan.md is never edited).
- **PASS / PASS_WITH_CONCERNS, code path** → 1) /scenarios — write the behavior
  spec (recommended) · 2) /implement — build it directly · 3) Re-review if still unsure
  (/autoplan or /plan-review + /eng-review — adds a new timestamped review file).
- **PASS / PASS_WITH_CONCERNS, non-code path** → 1) /implement — produce the deliverable,
  scenarios skipped (recommended) · 2) Re-review · 3) Back to /plan (supersede).`;

const SCENARIOS_EXIT = `${HEADER}

scenarios only runs for the code path — a non-code change stopped at Step 0.2 — so there
is a single option set, regardless of the scope read above.

scenarios.md is the acceptance standard. Offer:
- 1) /implement — build it against these scenarios (recommended)
- 2) Revise scenarios — re-run /scenarios to regenerate (this OVERWRITES scenarios.md)
- 3) Not now — leave it; the frozen plan + scenarios.md just wait.`;

const IMPLEMENT_EXIT = `${HEADER}

The implementation is committed (one branch, commits tagged [<plan-id>]). Offer:
- 1) /review — code-review this implementation (recommended)
- 2) Next plan — pick the next one to implement
- 3) Pause — leave it; the branch and commits just wait.`;
