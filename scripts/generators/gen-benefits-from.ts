/**
 * @fileoverview 前置产物提议——注入到 autoplan/plan-review/plan-arch-review/plan-case。
 * 定位不到 plan.md 时不硬停:提议当场跑 /plan 产出计划再接着执行本 skill;
 * 用户不跑则干净停下(这些 skill 没有 plan.md 就没有工作对象,无降级路径)。
 */
export function genBenefitsFrom(): string {
    return `## Prerequisite Skill Offer

When the plan location check above finds no plan for this branch, offer the
prerequisite skill instead of stopping cold.

Say to the user via AskUserQuestion:

> "No plan found for this branch. /plan produces a structured problem statement,
> premise challenge, and explored alternatives — it gives this skill much
> sharper input to work with. Takes about 10 minutes. The plan is per-requirement,
> not per-product — it captures the thinking behind this specific change."

Options:
- A) Run /plan now (recommended — we'll pick up the work right after)
- B) Stop for now — I'll create the plan myself and re-run this skill

Recommendation: A. Exception: in spawned/headless sessions choose B — an
unattended run must not walk /plan's interactive questions.

If they choose A:

Say: "Running /plan inline. Once the plan is ready, I'll pick up the work
right where we left off."

Read \`\${CLAUDE_PLUGIN_ROOT}/skills/plan/SKILL.md\` and follow it inline to
produce the plan — skip plan's Preamble block (already in your context) and
its Next Steps section (this skill, not /autoplan, is the next step here).
When it completes, re-run the plan location check above.

If a plan is now found, read it and continue this skill from the step after
the location check. If none was produced (the user may have cancelled),
stop — without a plan there is nothing for this skill to work on.

If they choose B: stop cleanly. "Run /plan when ready, then re-run this skill."
Do not re-offer later in the session — if the plan location check hits 0 lines
again after a declined offer, stop with "No plan on branch <branch> — run /plan
first."`;
}
