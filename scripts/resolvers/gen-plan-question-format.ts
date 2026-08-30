/**
 * @fileoverview 构建 Plan 阶段的工程需求补充规则
 */

/**
 * 生成 Plan 调查后的缺失信息检查规则
 *
 * 由 plan Skill 在相关 Plan 搜索前消费，只补充会改变工程方案的信息
 * @returns 四类缺失信息及提问边界
 */
export function genPlanQuestionFormat(): string {
    return `Check only these four engineering facts after investigating the request and repository:

1. What behavior must change.
2. What behavior must remain unchanged.
3. What scope is included in this Plan.
4. How completion will be verified.

Use the user's request, earlier answers, code, tests, documentation, and current behavior before asking
anything. Do not ask when the request or repository evidence already answers it. Ask only when a fact is
missing or contradictory and the answer would materially change the Plan. Ask one decision at a time via
AskUserQuestion and wait for its answer.

For each unresolved fact, show the evidence already known and explain what part of the Plan depends on the
answer. Do not turn repository facts into preference questions. Do not ask for implementation details that
belong in the later approach comparison.

When all four facts are established, continue to Related Plan Discovery. If the user cannot settle a fact
that is not required to compare approaches, record it in \`openQuestions\`. If the missing fact prevents a
responsible approach comparison, stop and state exactly what information is still required.`;
}
