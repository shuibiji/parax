/**
 * @fileoverview 出口"下一步"指引,跨阶段共享:跑完一步 → 动态列选项 → 建议 + 停。
 * 原则(对齐手动 opt-in 流水线):skill 跑完绝不自动调下一个,只呈现选项让用户点。
 * 选项随两件事变:① 当前 skill(plan / 评审 / autoplan)② 需求是不是代码
 *   (来自 plan.ts classify;出口处现读一次,不靠记忆)。
 */
import type { BuildContext } from "./index.ts";

/** 各 skill 的出口指引;未挂出口的 skill 返回空串(不注入)。 */
export function genNextSteps(ctx: BuildContext): string {
  switch (ctx.skillName) {
    case "plan":
      return PLAN_EXIT;
    case "plan-review":
    case "eng-review":
      return REVIEW_EXIT;
    case "autoplan":
      return AUTOPLAN_EXIT;
    default:
      return "";
  }
}

// 公共开场:出口先判 track,再按表给选项,全程"建议 + 停"。
const HEADER = `## Next Steps (suggest + stop — never auto-invoke)

Read the track once: \`bun \${CLAUDE_PLUGIN_ROOT}/bin/plan.ts classify <plan.md>\`
→ \`{code: true|false}\`. Present the matching options via AskUserQuestion, then STOP
and let the user pick. Do NOT run the next skill yourself.`;

const PLAN_EXIT = `${HEADER}

plan.md is frozen. Offer:
- **code**: 1) /autoplan — one-shot, runs every review (recommended) ·
  2) /plan-review — just the foundational review · 3) Not now — leave it; review later.
- **non-code**: 1) /plan-review — foundational review (recommended) · 2) Not now.

"Not now" is a plain suggestion — nothing is recorded; the frozen plan.md just waits.`;

const REVIEW_EXIT = `${HEADER}

This applies only when the user ran this review STANDALONE. When /autoplan dispatched
you, it owns the hand-off — just write your verdict file and return.

Standalone, by latest Verdict:
- **FAIL** (either track) → 1) Back to /plan (supersede — a new requirement that
  replaces this one; the frozen plan.md is never edited) · 2) Re-review.
- **PASS / PASS_WITH_CONCERNS, code** → 1) /autoplan — complete + summarize reviews
  (recommended) · 2) /eng-review — add the technical review if not run · 3) /scenarios —
  write the spec · 4) Re-review if still unsure.
- **PASS / PASS_WITH_CONCERNS, non-code** → 1) /implement — produce the deliverable
  (no scenarios) · 2) Re-review · 3) Back to /plan (supersede).`;

const AUTOPLAN_EXIT = `${HEADER}

By the summary Verdict:
- **FAIL** (either track) → Back to /plan (supersede — a fresh requirement replaces this
  one; the frozen plan.md is never edited).
- **PASS / PASS_WITH_CONCERNS, code** → 1) /scenarios — write the behavior spec
  (recommended) · 2) /implement — build it directly · 3) Re-review if still unsure
  (/autoplan or /plan-review + /eng-review — adds a new timestamped review file).
- **PASS / PASS_WITH_CONCERNS, non-code** → 1) /implement — produce the deliverable,
  scenarios skipped (recommended) · 2) Re-review · 3) Back to /plan (supersede).`;
