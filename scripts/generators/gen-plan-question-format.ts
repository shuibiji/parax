/**
 * @fileoverview plan Step 2 动机澄清——三条必问,问"做什么",不问"怎么做"。
 * 替代旧 11 题诊断池;技术排查(根因/复现/库选/测试覆盖/重构步骤/影响面)移到 plan-arch-review。
 */
export function genPlanQuestionFormat(): string {
    return `Step 2 asks three questions that clarify WHAT to build. They are mandatory.
Ask one at a time via AskUserQuestion. Push for specifics on each.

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
- Answer is vague → push once for specifics. Still vague → mark unverified, do not block, continue.
- Answers reveal no real problem → stop, record why, clean up.`;
}
