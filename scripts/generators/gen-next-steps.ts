/**
 * @fileoverview 出口"下一步"指引,跨阶段共享:跑完一步 → 动态列选项 → 建议 + 停。
 * 原则(对齐手动 opt-in 流水线):skill 跑完绝不自动调下一个,只呈现选项让用户点。
 */
import type { BuildContext } from "./index.ts";

/** 各 skill 的出口指引;未挂出口的 skill 返回空串(不注入)。 */
export function genNextSteps(ctx: BuildContext): string {
  switch (ctx.skillName) {
    case "plan":
      return PLAN_EXIT;
    case "plan-review":
      return PLAN_REVIEW_EXIT;
    case "arch-review":
      return ARCH_REVIEW_EXIT;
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

// 公共开场:出口先读用户偏好,再给选项,全程"建议 + 停"。
const HEADER = `## Next Steps (suggest + stop — never auto-invoke)

Before presenting, read the output preference:
\`bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-config-get.ts explain_level\` → \`default\` | \`terse\`
(terse = trim the prose to the bare options).

Present the matching options via AskUserQuestion, then STOP and let the user pick.
Do NOT run the next skill yourself.`;

const PLAN_EXIT = `${HEADER}

plan.md is ready for review. Offer:
- 1) /autoplan — one-shot, runs plan-review + arch-review (recommended)
- 2) /plan-review — standalone foundational review
- 3) /arch-review — standalone technical review
- 4) Not now — plan.md waits until you're ready.`;

const PLAN_REVIEW_EXIT = `${HEADER}

This applies only when the user ran plan-review STANDALONE. When /autoplan dispatched
you, it owns the hand-off — just write your findings to plan.md and return.

Standalone, by latest Verdict:
- **FAIL** → 1) Fix the problem in plan.md directly, then re-run this review.
- **PASS** → 1) /arch-review — add the technical review (recommended)
  2) /autoplan — complete + summarize reviews
  3) /scenarios — write the behaviour spec
  4) Re-review if still unsure.`;

// arch-review 自己的出口:不再自指 /arch-review(它刚跑完),按 verdict 指向真正的下一步。
const ARCH_REVIEW_EXIT = `${HEADER}

This applies only when the user ran arch-review STANDALONE. When /autoplan dispatched
you, it owns the hand-off — just write your findings to plan.md and return.

Standalone, by latest Verdict:
- **FAIL** → 1) Fix the problem in plan.md directly · 2) Re-review after the plan is narrowed.
- **PASS** → 1) /autoplan — summarize plan-review + arch-review together (recommended)
  2) /scenarios — write the behaviour spec
  3) /plan-review — add the foundational review if not yet run
  4) Re-review if still unsure.`;

const AUTOPLAN_EXIT = `${HEADER}

By the summary Verdict:
- **FAIL** (any type) → Fix the problem in plan.md directly, then re-run the review.
- **PASS** → 1) /scenarios — write the behavior spec (recommended)
  2) /implement — build it directly
  3) Re-review if still unsure (/autoplan or /plan-review + /arch-review).`;

const SCENARIOS_EXIT = `${HEADER}

scenarios.md is the acceptance standard. Offer:
- 1) /implement — build it against these scenarios (recommended)
- 2) Revise scenarios — re-run /scenarios to regenerate
- 3) Not now — leave it; the plan + scenarios.md wait.`;

const IMPLEMENT_EXIT = `${HEADER}

The implementation is committed (one branch, commits tagged [<plan-id>]). Offer:
- 1) /review — code-review this implementation (recommended)
- 2) Next plan — pick the next one to implement
- 3) Pause — leave it; the branch and commits just wait.`;
// refs: bin/parax-config-list.ts bin/parax-config-set.ts
