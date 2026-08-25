/**
 * @fileoverview /plan 需要落实的三个需求字段:为什么做、不做会怎样、这轮做到哪。
 *
 * 用户来一句"给我加个缓存",这是解决方案不是问题。这三个字段把话拉回问题本身:
 * 1. 为什么 —— 解决的到底是什么问题?痛在哪?答"代码太乱"这种不算完整,
 *    要能说出一件具体发生过的事。用户张口就是方案的,推回去问一次:
 *    "这听着像做法,那它解决的问题是什么?"
 * 2. 代价 —— 什么都不做会怎样?尽量量化:费多少时间、出过什么错、影响谁。
 * 3. 范围 —— 这轮做什么、明确不做什么、什么绝对不能碰。
 *
 * 字段必须落实,问题数量不固定。先从用户原话中提取,只问缺失、含糊或互相冲突的
 * 字段;已经答过的不得换个说法再问。含糊答案只追问一次,仍含糊就记进计划的
 * Open Questions 段继续。要是整理下来发现根本没有真问题,就停下并说明原因。
 *
 * 这里只落实"做什么/为什么",不问"怎么做"——技术问题各有各的去处:
 * 追根因是 /plan 第一步代码调查的活,复现靠 implement 先写复现测试,
 * 怎么建、依赖怎么选、影响面多大、测试策略,全归 plan-eng-review。
 *
 * 模板里写 {{PLAN_QUESTION_FORMAT}},构建时换成这个函数的返回值。
 *
 * 消费方(1 个):
 * - plan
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
