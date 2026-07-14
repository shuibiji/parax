/**
 * @fileoverview /plan 开头的三个必答题:为什么做、不做会怎样、这轮做到哪。
 *
 * 用户来一句"给我加个缓存",这是解决方案不是问题。这三问就是把话逼回到问题上,
 * 一次问一个,等答完再问下一个:
 * 1. 为什么 —— 解决的到底是什么问题?痛在哪?答"代码太乱"这种算没答,
 *    要能说出一件具体发生过的事。用户张口就是方案的,推回去问一次:
 *    "这听着像做法,那它解决的问题是什么?"
 * 2. 代价 —— 什么都不做会怎样?要能量化:费多少时间、出过什么错、影响谁。
 * 3. 范围 —— 这轮做什么、明确不做什么、什么绝对不能碰。
 *
 * 三问都答清楚了才往下走(下一步是证伪闸)。答得含糊就追问一次,还含糊就记进
 * 计划的 Open Questions 段,不拦着,继续走。要是答下来发现根本没有真问题,
 * 就停下、记下为什么、收摊。
 *
 * 这里只问"做什么/为什么",不问"怎么做"——技术问题各有各的去处:
 * 追根因是 /plan 第一步代码调查的活,复现靠 implement 先写复现测试,
 * 怎么建、依赖怎么选、影响面多大、测试策略,全归 plan-eng-review。
 *
 * 模板里写 {{PLAN_QUESTION_FORMAT}},构建时换成这个函数的返回值。
 *
 * 消费方(1 个):
 * - plan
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
