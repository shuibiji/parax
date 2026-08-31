/**
 * @fileoverview 构建缺少计划时的前置 Skill 提议规则
 */

/**
 * 生成计划消费阶段的前置 Skill 提议规则
 *
 * 由 autoplan plan-review plan-eng-review 和 plan-case Skills 在找不到计划时消费
 * @returns 内联运行 Plan 或停止当前流程的提议规则
 */
export function genBenefitsFrom(): string {
    return `## Prerequisite Skill Offer

When the plan check above finds no plan for this branch, offer the
prerequisite skill instead of stopping cold.

Say to the user via AskUserQuestion:

> "No plan found for this branch. /plan produces a structured problem statement,
> premise challenge, and explored alternatives — it gives this skill much
> sharper input to work with. Takes about 10 minutes. The plan is per-requirement,
> not per-product — it captures the thinking behind this specific change."

Options:
- A) Run /plan now (recommended — we'll pick up the work right after)
- B) Stop for now — I'll create the plan myself and re-run this skill

Recommendation: A. Exception — this overrides the preamble's AskUserQuestion
failure fallback: when that fallback fires in a \`spawned\` session it would
auto-choose the recommended option (A), which walks an unattended child straight
into /plan's interactive questions. Choose B instead. \`headless\` follows the
preamble's BLOCKED rule and must end its final response with: "No plan on branch
<branch> — run /plan first, then re-run this skill."

If they choose A:

Say: "Running /plan inline. Once the plan is ready, I'll pick up the work
right where we left off."

Read \`\${PARAX_ROOT}/skills/plan/SKILL.md\` and follow it inline to
produce the plan — skip plan's Preamble block (already in your context) and
its Next Steps section (that's /plan's hand-off to its own next stage; you're
only borrowing /plan here, so resume this skill's work instead).

When /plan completes, keep its exact canonical \`PLAN_FILE\` and strict
\`PLAN_SNAPSHOT\`. Do not re-run default selection or scan the Plan directory.
Continue the plan check above through its carried exact-path branch: run
\`snapshot-durable\` against that same \`PLAN_FILE\`, replace \`PLAN_SNAPSHOT\` with
the complete returned object, and continue this skill from the step after the
plan check above. If /plan returned no canonical \`PLAN_FILE\` and
\`PLAN_SNAPSHOT\` (the user may have cancelled), stop — without a plan there is
nothing for this skill to work on.

If they choose B: stop cleanly. "Run /plan when ready, then re-run this skill."
Do not re-offer later in the session — if the plan check finds no plan
again after a declined offer, stop with "No plan on branch <branch> — run /plan
first."`;
}
