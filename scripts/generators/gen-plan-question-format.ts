/**
 * @fileoverview plan Step 2.3 动机三问——问"做什么/为什么",不问"怎么做"。
 * 技术类问题不在这里问:根因追查是 plan Step 1 代码调查的活,复现靠 implement
 * 的 TDD(先写复现测试),怎么建/依赖取舍/影响面/测试策略归 plan-eng-review 的六维。
 */
export function genPlanQuestionFormat(): string {
    return `Step 2.3 asks three questions that clarify WHAT to build. They are mandatory.
Ask one at a time via AskUserQuestion, waiting for each answer.

#### Q1: Why — What problem does this solve? What's the concrete pain?

A good answer:
  Names a specific scenario or past incident. "Every time I switch branches and need
  a historical plan, I grep the directory by hand — 3-5 minutes, several times a week."

A weak answer:
  "The code is messy." / "UX could be better." / "It feels like we should."
  Cannot name one concrete thing that happened.

If the ask is a solution ("add a cache"), push once:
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

- All three clear → Step 3 (falsification gate).
- Answer is vague → push once for specifics. Still vague → record it for plan.md's
  Open Questions section (Step 5 writes it there), do not block, continue.
- Answers reveal no real problem → stop, record why, clean up.`;
}
