/**
 * @fileoverview 构建 Plan 阶段的工程需求补充规则
 */

/**
 * 生成 Plan 调查后的缺失信息检查规则
 *
 * 由 plan Skill 在 Phase 2 需求梳理时消费，只补充会改变工程方案的信息
 * @returns 四类缺失信息及提问边界
 */
export function genPlanQuestionFormat(): string {
    return `Use the request, earlier answers, repository evidence, tests, and documentation before asking
anything. Never ask again for information that is already settled. If the evidence is sufficient to compare
approaches without guessing, ask nothing.

Resolve only missing or contradictory information that could materially change one of these:

1. The behavior that must change.
2. The behavior that must remain unchanged.
3. The included boundary and explicit non-goals.
4. The evidence that will prove completion.

Ask one unresolved decision at a time through AskUserQuestion, show what is already known, and explain which
part of the Plan depends on the answer. After each question, STOP and wait for the user's answer before asking
another. Do not turn repository facts into preference questions or ask the user to choose implementation
details before the approach comparison.

A non-blocking unknown belongs in \`openQuestions\`. If the user declines further clarification, move every
non-blocking unknown there. Stop only when a remaining unknown would make the approach comparison guesswork,
and state exactly what is still required.`;
}
