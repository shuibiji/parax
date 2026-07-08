/**
 * @fileoverview 前置产物提议段。
 *
 * 解决的问题:autoplan / plan-review / plan-arch-review / plan-case 四个 skill
 * 的工作对象就是本分支的 plan.md——审的是计划、写的是计划的用例,
 * 没有计划就没活可干。用户忘了先跑 /plan 时,与其冷冰冰报错退出,
 * 不如当场给个台阶。
 *
 * 这段文字排在计划定位段之后,定位落空时弹窗给两个选择:
 * A)就地照 plan/SKILL.md 跑一遍 /plan,产出计划后接着干原来的活(推荐);
 * B)先停,用户自己建好计划再回来跑。
 * 选 B 或中途放弃就干净退出,同一会话不再重复提议。
 * 无人值守会话(spawned/headless)自动选 B——没人回答弹窗,不能卡死在那。
 *
 * implement 和 review 不带这段:它们没计划时有自己的降级模式
 * (standalone,照常干活但不闭环),用不着这个提议。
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
