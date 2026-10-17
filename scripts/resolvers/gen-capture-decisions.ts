/**
 * @fileoverview 构建规划与设计流程的长期决定记录规则
 */

/**
 * 生成规划发布后或设计决定形成时使用的记录规则
 *
 * 在模板渲染阶段供规划和设计入口消费，按各自时机记录已确认的长期决定
 * @param skillName 记录决定的 Skill 名称
 * @returns 决定筛选、写入和失败报告规则
 */
export function genCaptureDecisions(skillName: string): string {
    if (skillName === "plan-review") {
        return `### Decision Log

After the accepted Plan and strict Plan Review Ledger transaction are published, prepare one branch-scoped
summary of the settled review direction:

\`\`\`json
{"decision":"Plan review (<MODE>): <SCOPE_SUMMARY>","rationale":"<VERDICT>","alternatives_considered":"<APPROACH_SUMMARY>","scope":"branch","source":"skill","confidence":8}
\`\`\`

Use the actual mode, accepted scope count or held/reduced scope result, final verdict, and compared
approaches. Then write it best-effort:

\`\`\`bash
if ! printf '%s' "$DECISION_JSON" | bun \${PARAX_ROOT}/bin/parax-decision.ts write; then
  printf '%s\n' 'Decision Log write failed; the published Plan remains valid.' >&2
fi
\`\`\`

Show the command's actual error when it fails. Do not claim the decision was saved and do not roll back,
block, or invalidate the already published Plan. This summary is the only routine Decision Log entry for
the completed Plan Review; ordinary findings, risks, and tasks stay in their owned outputs.`;
    }
    const design = ["design-consultation", "design-shotgun", "design-html", "design-review"].includes(skillName);
    return `## Capture Decisions

${design
        ? "Apply this rule throughout the workflow: immediately after the user confirms a durable decision, record it before continuing the current step. Do not wait for a Plan or design artifact to be published. No PLAN_FILE or PLAN_SNAPSHOT is required. Do not ask for the same confirmation again. Skip ordinary one-round choices, unapproved suggestions and the same decision already recorded by the question rules. Image approval, Taste, artifact publication and Learning remain separate; do not record every image choice or finding as a lasting constraint. Do not rewrite these decisions at completion."
        : `After ${skillName} has published the accepted Plan and received its strict \`PLAN_SNAPSHOT\`, select only user-confirmed decisions that should constrain future Plans or sessions.${skillName === "plan-eng-review" ? " Enter after this run's Ledger and the caller's engineering summary. The caller writes that summary through the existing generic writer; this rule only captures the subsequent durable decisions." : ""}`} Do not copy every Plan section, alternative, task, risk, draft choice, or review finding into the Decision Log. If nothing crosses that durability boundary, write nothing.

For each durable decision, serialize this JSON shape as one JSON string:

\`\`\`json
{"decision":"...","rationale":"...","alternatives_considered":"...","scope":"repo","source":"skill","confidence":8}
\`\`\`

Use \`scope:"branch"\` for a decision that applies only to the current branch, or \`scope:"issue"\` with an explicit \`issue\` value for an issue-only decision. In the same Bash call, assign the exact serialized string to \`DECISION_JSON\`, then run:

\`\`\`bash
printf '%s' "$DECISION_JSON" | bun \${PARAX_ROOT}/bin/parax-decision.ts write
\`\`\`

When an accepted decision replaces an active row, pass that row's exact id through \`supersede\` instead:

\`\`\`bash
printf '%s' "$DECISION_JSON" | bun \${PARAX_ROOT}/bin/parax-decision.ts supersede "<target-id>"
\`\`\`

Do not write an intermediate semantic file. A successful write returns the stored event as JSON.
${design
        ? "After each immediate write attempt, read the derived active snapshot before continuing:"
        : "After all write attempts, or immediately when there is nothing durable to write, read the derived active snapshot:"}

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-decision.ts read-active
\`\`\`

${design
        ? "After each immediate write attempt, read the active snapshot and use the actual result to continue the current business step. If writing or readback fails, report the actual error and affected decision. State uncertain save results explicitly; do not claim a failed or unconfirmed decision was saved, claim a Plan was published, or leave the current step."
        : `If a write or supersede command fails, preserve its actual error and print exactly:

\`\`\`text
Plan published successfully.
Decision Log write failed: <actual error>
\`\`\`

${skillName === "plan-design-review" || skillName === "plan-eng-review" || skillName === "plan-case-review"
        ? "Report the actual error and the affected decision. If the save result is unconfirmed, say so explicitly. The published Plan and Review Log remain valid. Continue with Dashboard, Review Report, Learning, and Handoff. Do not claim an unconfirmed or failed decision was saved."
        : "Then continue to Handoff with the already published Plan. Do not claim the failed decision was saved or invalidate the Plan."}`}`;
}
