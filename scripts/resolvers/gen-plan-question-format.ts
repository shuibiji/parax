/**
 * @fileoverview 构建计划阶段的问题澄清格式
 */

/**
 * 生成 Plan 阶段的需求澄清规则
 *
 * 由 plan Skill 在反证检查前消费并落实原因代价和范围
 * @returns 需求澄清规则
 */
export function genPlanQuestionFormat(): string {
    return `Resolve all three fields that clarify WHAT to build: Why, Cost, and Scope.
The fields are mandatory; three questions are not. Extract answers from the user's existing
request and earlier answers before asking anything. Do not ask for a field the user has already
answered. Ask only for fields that are missing, vague, or contradictory, one at a time via
AskUserQuestion, waiting for each answer.

#### Q1: Why — What problem does this solve? What's the concrete pain?

A good answer:
  Names a specific scenario or past incident. "Every time I switch branches and need
  a historical plan, I grep the directory by hand — 3-5 minutes, several times a week."

A weak answer:
  "The code is messy." / "UX could be better." / "It feels like we should."
  Cannot name one concrete thing that happened.

If the ask is a solution ("add a cache") and the underlying problem is still missing, push once:
  "That sounds like an approach, not the problem. What's the real thing it solves?"

#### Q2: Cost — What happens if we do nothing?

A good answer:
  Quantifies the cost: time lost, errors caused, rework, people affected.
  "Every cross-branch plan lookup costs 3-5 minutes of manual grep. Over a week, ~30 min."

A weak answer:
  "It's not great." / "We might need it later." / Cannot name a concrete cost.

#### Q3: Scope — What's in this round, what's explicitly out, what must not be touched?

A good answer:
  Concrete scope, explicit non-goals, clear red lines.
  "This round: plan lookup only. Out: plan-case and review lookup. Red line: existing
  branch-keyed plan file resolution must not break."

A weak answer:
  "We'll do what we can." / States scope but draws no boundary. / Red lines unstated.

#### Common Exit

- All three fields clear, whether supplied up front or answered here → Step 3 (falsification gate).
- A required field is vague → push once for specifics. Still vague → record it for plan.md's
  Open Questions section (Step 5 writes it there), do not block, continue.
- The resolved fields reveal no real problem → stop, record why, clean up.`;
}
