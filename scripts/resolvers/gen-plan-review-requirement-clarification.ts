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
    return `### Revisit requirements that need clarification

Use this step only if the Premise Challenge shows that the problem definition or requested outcome needs more work.
In a standalone Plan Review, ask the user once whether to run the requirement-shaping part of \`/parax-plan\`.
If the user declines, continue this Plan Review from the current evidence and do not ask again during this run.
Inside Autoplan, follow the parent's rules for automatic decisions, Taste, and User Challenges without asking for mid-run business confirmation.
Keep the user's original direction for unresolved challenges; public permissions still apply.

When the user agrees or Autoplan selects clarification, use the Read tool to load the complete
\`\${PARAX_ROOT}/skills/plan/SKILL.md\`. If that file cannot be loaded, report the read error, state that Plan
clarification is unavailable, and continue this review from the current \`PLAN_TEMP\`; never invent the missing Plan rules.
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

Carry forward the answers already settled in the Premise Challenge. In Phase 2.5, treat related Plans as
evidence for this Plan; do not ask the user to choose a different Plan or start fresh. Ask about reuse only
if it would change the proposed solution. In Autoplan, route that choice through the parent. Keep the
existing permission rules for external research and Independent Review.

Before Phase 5, use the complete plan-writing instructions. On Codex, use the Phase 5 text already included
in the loaded Skill. On Claude, read the referenced writing Section if it has not already been loaded. If
that read fails, use the same unavailable exit as for the Skill. Apply the loaded Skill's self-check only to
the steps borrowed here. Independent Review keeps its existing optionality, permission, host and unavailable
branches; declined, unavailable or omitted review must preserve the existing evidence, not write null.
When presenting the candidate in those cases, say that Independent Review added no new evidence and that
any independent review evidence shown is from an earlier review.

Build the complete candidate from the latest strict revision plus proposed changes, preserving unrelated
nodes. Run the existing Spec Review with its five checks, at most three rounds and its repeated-issue stop.
With no usable round, say that this candidate was not reviewed and keep the existing concerns. If a later
round fails, keep the usable findings, identify the draft they covered, and say whether the current draft
was reviewed. Report the actual limitation and retain outstanding concerns.

When this Spec Review loop ends, before the candidate decision, record its results once if at least one
round was usable and all five metrics are known. Use the loaded Plan's \`parax-spec-review.ts write plan\`
step with the exact current \`PLAN_FILE\`; the record stores its filename. Use the actual number of usable
rounds and distinct issues found, fixed and remaining, and the most recent integer score from 1 to 10.
If a required value is missing, skip the statistic without requesting another review. If staging fails,
the host refuses to run the writer, or the writer rejects the input before saving, say that no record was written. Report the actual error and
keep any available input and diagnostic. If the append may have succeeded before the error, report the
save as unconfirmed and do not append again automatically. If the writer succeeded and only input cleanup
failed, keep the receipt and report the cleanup error. Continue the review. Whether the candidate is later
adopted or the parent publishes does not change this record, and the parent does not write it again.

Present actual results and the complete candidate, not only changed fields. Standalone uses Accept, Revise
and Restart: Accept adopts this candidate; it does not publish the Plan. Revise updates and redisplays the
candidate without another Spec Review. Restart returns to Phase 2: Requirement Clarification. Reuse answers
that still apply and run Phase 2.5 as soon as you have the requirement statement.
Inside Autoplan, use automatic decisions or Autoplan's single final business gate. Do not automatically adopt
a change to the user's direction or a requirement the user has not confirmed.
If clarification stops or is cancelled at any point before a candidate is adopted, state the unadopted work and keep the original
revision; a statistic already recorded for this attempt stays as recorded. Resume the parent Plan Review
where it paused, using the unchanged \`PLAN_TEMP\`.

Skip the Plan Skill's Preamble, Prior Decisions, Prior Learnings, standalone Plan write,
publication, Decision Log, Learning, Exit, Handoff, and next-step recommendation. A related Plan found by
Phase 2.5 is evidence only: this nested run cannot replace \`PLAN_FILE\`, create a successor Plan, or change
the current Plan's identity. Return any unowned action to the parent. Borrowed reviews never replace the
parent's own Outside Voice or Autoplan phase reviews.

After adoption, compare the permitted fields with \`PLAN_SNAPSHOT.planBase\` from the latest strict readback
of the same \`PLAN_TEMP\`. Build one flat \`PlanBaseUpdate\` JSON object for the patch below, containing
only fields whose confirmed non-empty string value actually changed. Its allowed keys are the fourteen
existing base fields plus \`independentReviewEvidence\` and \`reviewerConcerns\`.
If adoption removes a whole base section, start with the replacement below instead of running this patch first.
Update independent evidence only from a usable review and its actual decision. Update reviewer concerns
only from actual Spec Review results and accepted handling; retain other valid concerns and Autoplan's
Decision Audit Trail. Describe genuinely resolved concerns truthfully instead of inventing a node-clearing operation.

Merge still-valid original content before replacing each complete field. Do not include \`null\`, unchanged
fields, the title, \`supersedes\`, \`restorePoint\`, failure modes, tasks, design nodes, Review Report or CASE.
A finding outside these owned fields remains a concern for the parent, not a completed correction.
An empty difference means no update command is needed.

For a non-empty patch, use Write to stage the JSON in one unique managed input under
\`\${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/\` and update the same revision:

\`\`\`bash
: "\${PLAN_TEMP:?set PLAN_TEMP from prepare-revision}"
: "\${PLAN_BASE_UPDATE_INPUT:?set PLAN_BASE_UPDATE_INPUT to the staged JSON path}"
bun "\${PARAX_ROOT}/bin/parax-plan.ts" update-base "$PLAN_TEMP" < "$PLAN_BASE_UPDATE_INPUT" || exit $?
bun "\${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$PLAN_TEMP" || exit $?
\`\`\`

For an accepted section deletion, stage the complete base body as \`PLAN_BASE_REPLACE_INPUT\` under the
same directory: \`supersedes\`, \`restorePoint\`, all fourteen \`sections\` and \`independentReviewEvidence\`.
Include the adopted changes to other base sections. Copy unchanged values and the prior independent
evidence from the latest strict snapshot. Set each deleted section to \`null\`.

\`\`\`bash
: "\${PLAN_BASE_REPLACE_INPUT:?set PLAN_BASE_REPLACE_INPUT to the staged base body path}"
bun "\${PARAX_ROOT}/bin/parax-plan.ts" replace-base "$PLAN_TEMP" "$PLAN_BASE_REPLACE_INPUT" || exit $?
bun "\${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$PLAN_TEMP" || exit $?
\`\`\`

After this replacement and its strict readback succeed, use the patch above only for adopted changes to
\`independentReviewEvidence\` or \`reviewerConcerns\`. Do not patch the base sections a second time.

Retain the last successful readback as \`PLAN_SNAPSHOT\`. Check the adopted values, the unchanged fields,
that every deleted section is gone, and the unchanged \`PLAN_TEMP\` path. Remove the inputs only after these
checks pass. Report a cleanup error separately; keep the confirmed revision. If a write, strict readback,
or comparison fails, keep \`PLAN_TEMP\` and the staged inputs. Report what succeeded and stop the parent
steps that depend on the unconfirmed revision; do not claim rollback. On success or no changes, continue
the original Foundation Analysis where it left off, using the latest strict snapshot.`;
}
