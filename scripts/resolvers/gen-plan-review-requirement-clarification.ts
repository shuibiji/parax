/**
 * @fileoverview 构建 Plan Review 按需复用 Plan 需求梳理阶段的规则
 */

/**
 * 生成 Plan Review 发现需求定义有误时的 Plan 子流程
 *
 * 由 plan-review 的 Premise Challenge 阶段消费，只复用 Plan 的需求梳理章节并把实际变化
 * 局部更新到当前 PLAN_TEMP，不运行 Plan 自己的发布与收尾流程
 * @returns 受父流程约束的 Plan 章节执行和局部更新规则
 */
export function genPlanReviewRequirementClarification(): string {
    return `### Re-run Plan clarification when the requirement itself is wrong

If the Premise Challenge shows that the problem definition or requested outcome must be worked out
again, ask the user once whether to run the requirement-shaping part of \`/plan\`. If the user declines,
continue this Plan Review from the current evidence and do not ask again during this run.

If the user accepts, use the Read tool to load the complete
\`\${PARAX_ROOT}/skills/plan/SKILL.md\`. If that file cannot be loaded, state that Plan clarification is
unavailable and continue this review from the current \`PLAN_TEMP\`; never invent the missing Plan rules.
The parent \`/plan-review\` controls this nested execution. Follow only these named sections from the
loaded Plan Skill, in their original order:

1. \`Phase 1: Context Gathering\`
2. \`Phase 2: Requirement Clarification\`
3. \`Phase 2.5: Related Plan Discovery\`
4. \`Phase 2.75: External Practices\`
5. \`Phase 3: Premise Challenge\`
6. \`Phase 4: Alternatives Generation\`
7. \`Phase 4.5: Plan Synthesis\`

Skip the Plan Skill's Preamble, Prior Decisions, Prior Learnings, independent review, formal Plan write,
publication, Decision Log, Learning, Exit, Handoff, and next-step recommendation. A related Plan found by
Phase 2.5 is evidence only: this nested run cannot replace \`PLAN_FILE\`, create a successor Plan, or change
the current Plan's identity. If a loaded section would leave the allowed list, return control to the parent
instead. If the nested work fails before producing confirmed revised semantics, explain what was unavailable
and continue the current review without fabricating changes.

After the nested sections return confirmed semantics, compare every Plan base field with
\`PLAN_SNAPSHOT.planBase\` and the latest strict \`PLAN_TEMP\` readback. Build one flat
\`PlanBaseUpdate\` JSON object containing only fields whose confirmed non-empty string value actually
changed. Allowed keys are the existing Plan base section fields plus \`independentReviewEvidence\`.
Do not include \`null\`, unchanged fields, \`supersedes\`, \`restorePoint\`, Failure Modes, Implementation
Tasks, Review Report, or CASE. An empty difference means no update command is needed.

For a non-empty difference, use the Write tool to stage that JSON in one unique file under
\`\${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/\`, read it back, and then update only the current revision:

\`\`\`bash
: "\${PLAN_TEMP:?set PLAN_TEMP from prepare-revision}"
: "\${PLAN_BASE_UPDATE_INPUT:?set PLAN_BASE_UPDATE_INPUT to the staged JSON path}"
bun \${PARAX_ROOT}/bin/parax-plan.ts update-base "$PLAN_TEMP" < "$PLAN_BASE_UPDATE_INPUT" || exit $?
bun \${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP" || exit $?
rm -f -- "$PLAN_BASE_UPDATE_INPUT"
\`\`\`

Retain the successful \`read-revision\` object as the new \`PLAN_SNAPSHOT\`. Confirm that every supplied
field changed, every omitted field stayed byte-equivalent in semantic value, and the same \`PLAN_TEMP\`
path remains active. A failed update or strict readback stops the workflow and preserves \`PLAN_TEMP\` plus
the staged JSON for diagnosis. The model never edits \`PLAN_FILE\` directly.`;
}
