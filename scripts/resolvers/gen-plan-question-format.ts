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

Ask about a gap or contradiction only if the answer is needed to compare approaches and could materially
affect one of the following:

1. The behavior that must change.
2. The behavior that must remain unchanged.
3. What is in scope and what is explicitly out of scope.
4. The evidence that will prove completion.

Ask about one unresolved point at a time using the AskUserQuestion Format. Explain what you already know
and which part of the Plan depends on the answer. Wait while the question is pending. Once it is resolved,
use the result to decide whether you need to ask anything else. Do not turn repository facts into preference
questions or ask the user to choose implementation details before the approach comparison.

A non-blocking unknown belongs in \`openQuestions\`. If the user declines further clarification, move every
non-blocking unknown there. Stop only when a remaining unknown would make the approach comparison guesswork,
and state exactly what is still required.`;
}
