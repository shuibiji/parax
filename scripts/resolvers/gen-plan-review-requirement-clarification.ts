/**
 * @fileoverview 构建 Plan Review 复用 Plan 梳理和复核步骤的规则
 */

/**
 * 生成 Plan Review 前提挑战阶段使用的完整需求重梳规则
 *
 * 由 plan-review 消费。父流程保留同一 Plan 的决定、修订和发布权限，Autoplan 内沿用编排方的决定规则
 * @returns 借用步骤、字段权限、写回方式和复核统计规则
 */
export function genPlanReviewRequirementClarification(): string {
    return `### Re-run Plan clarification when the requirement itself is wrong

If the Premise Challenge shows that the problem definition or requested outcome must be worked out
again, ask the user once whether to run the requirement-shaping part of \`/parax-plan\`. If the user declines,
continue this Plan Review from the current evidence and do not ask again during this run.
Inside Autoplan, use the parent's automatic decisions and User Challenges instead of adding a mid-run
business confirmation. Preserve the user's original direction for unresolved challenges; public permissions still apply.

If the user accepts, use the Read tool to load the complete
\`\${PARAX_ROOT}/skills/plan/SKILL.md\`. If that file cannot be loaded, state that Plan clarification is
unavailable and continue this review from the current \`PLAN_TEMP\`; never invent the missing Plan rules.
The parent \`/parax-plan-review\` controls this nested execution. Execute these existing steps:

1. \`Phase 1: Context Gathering\`
2. \`Phase 2: Requirement Clarification\`: as soon as the requirement statement is obtained, run
   \`Phase 2.5: Related Plan Discovery\`, then continue the remaining clarification
3. \`Phase 2.75: External Practices\`
4. \`Phase 3: Premise Challenge\`
5. \`Independent Review (optional)\`
6. \`Phase 4: Alternatives Generation\`
7. \`Phase 4.5: Plan Synthesis\`
8. \`Phase 5: Formal Plan\`

Before Phase 5, read the complete plan-writing Section required by the loaded Skill. A missing Section
has the same unavailable exit as a missing Skill. Independent Review keeps its existing optionality,
permission, host and unavailable branches; declined, unavailable or omitted review must preserve the existing evidence,
not write null or claim that old evidence came from this attempt.

Build the complete candidate from the latest strict revision plus proposed changes, preserving unrelated
nodes. Run the existing Spec Review with its five checks, at most three rounds, repeated-issue stop and
unavailable exit; do not add a fourth round or invent review results, scores or statistics. When Spec
Review is unavailable, state that this candidate was not reviewed in this attempt and keep the existing
concerns. Present actual results and the complete candidate, not only changed fields. Standalone uses Accept, Revise and Restart:
Accept adopts this candidate; it does not publish the Plan. Revise and Restart return to the corresponding
loaded Plan step. Inside Autoplan, use automatic decisions or Autoplan's single final business gate.
If the candidate is unfinished or cancelled before adoption, state the unadopted work and keep the original
revision; a statistic already recorded for this attempt stays as recorded.

Skip the Plan Skill's Preamble, Prior Decisions, Prior Learnings, standalone Plan write,
publication, Decision Log, Learning, Exit, Handoff, and next-step recommendation. A related Plan found by
Phase 2.5 is evidence only: this nested run cannot replace \`PLAN_FILE\`, create a successor Plan, or change
the current Plan's identity. Return any unowned action to the parent. Borrowed reviews never replace the
parent's own Outside Voice or Autoplan phase reviews.

After adoption, compare the permitted fields against \`PLAN_SNAPSHOT.planBase\` and the latest strict
\`PLAN_TEMP\` readback. Build one flat \`PlanBaseUpdate\` JSON object containing only fields whose confirmed non-empty string value actually
changed. Allowed keys are the fourteen existing base fields plus \`independentReviewEvidence\` and \`reviewerConcerns\`.
A base section the user accepted to delete is not an update-base field; it uses replace-base below.
Update independent evidence only from a usable review and its actual decision. Update reviewer concerns
only from actual Spec Review results and accepted handling; retain other valid concerns and Autoplan's
Decision Audit Trail. Describe genuinely resolved concerns truthfully instead of inventing a node-clearing operation.

Merge still-valid original content before replacing each complete field. Do not include \`null\`, unchanged
fields, the title, \`supersedes\`, \`restorePoint\`, failure modes, tasks, design nodes, Review Report or CASE.
A finding outside these owned fields remains a concern for the parent, not a completed correction.
An empty difference means no update command is needed.

For a non-empty difference, use Write to stage the closed JSON in one unique managed input under
\`\${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/\`, read it back, then update the same revision:

\`\`\`bash
: "\${PLAN_TEMP:?set PLAN_TEMP from prepare-revision}"
: "\${PLAN_BASE_UPDATE_INPUT:?set PLAN_BASE_UPDATE_INPUT to the staged JSON path}"
bun "\${PARAX_ROOT}/bin/parax-plan.ts" update-base "$PLAN_TEMP" < "$PLAN_BASE_UPDATE_INPUT" || exit $?
bun "\${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$PLAN_TEMP" || exit $?
rm -f -- "$PLAN_BASE_UPDATE_INPUT"
\`\`\`

When the adopted candidate deletes a whole base section, write the base fields with the existing
\`replace-base\` instead. Use Write to stage one complete base body as \`PLAN_BASE_REPLACE_INPUT\` under the
same directory, with \`supersedes\`, \`restorePoint\`, all fourteen \`sections\` and
\`independentReviewEvidence\`: copy every field and metadata value that this adoption does not change verbatim
from the latest strict readback, and set each deleted section to \`null\`. Copying an original value back does
not grant permission to change it. Apply any \`independentReviewEvidence\` or \`reviewerConcerns\` change with
\`update-base\` as above, then read the revision strictly:

\`\`\`bash
: "\${PLAN_BASE_REPLACE_INPUT:?set PLAN_BASE_REPLACE_INPUT to the staged base body path}"
bun "\${PARAX_ROOT}/bin/parax-plan.ts" replace-base "$PLAN_TEMP" "$PLAN_BASE_REPLACE_INPUT" || exit $?
bun "\${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$PLAN_TEMP" || exit $?
rm -f -- "$PLAN_BASE_REPLACE_INPUT"
\`\`\`

Retain the successful readback as \`PLAN_SNAPSHOT\`. Check supplied values against the adopted content,
unchanged fields against the prior revision, that every deleted section is gone, and the unchanged
\`PLAN_TEMP\` path. A failed update or strict readback stops the workflow and preserves \`PLAN_TEMP\` plus
the staged JSON for diagnosis. Do not claim rollback. On success or no changes, continue the original Foundation Analysis
and all remaining Plan Review work.

As soon as this clarification's Spec Review loop ends with at least one usable round, follow the loaded
Plan's existing \`parax-spec-review.ts write plan\` step with the exact current \`PLAN_FILE\` and the actual
iterations, issues found, fixed and remaining, and quality score. Whether the candidate is later adopted or
the parent publishes does not change this record, and the parent does not write it again. No usable round
means no statistic. If the write fails, report it, keep the input and diagnostic, say that the saved result is
unconfirmed, do not repeat the append automatically, and continue. These values describe this clarification
only, not all later parent edits, Plan Direction's \`write plan-review\` statistic or a phase Outside Voice record.`;
}
