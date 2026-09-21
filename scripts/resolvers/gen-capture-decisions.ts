/**
 * @fileoverview 构建 Plan 发布后记录长期决定的规则
 */

/**
 * 生成 Plan 发布阶段使用的长期决定记录规则
 *
 * 在模板渲染阶段供 plan、plan-review 和 plan-design-review 使用，确保正式发布并严格读回后的长期决定进入项目日志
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
    return `## Capture Decisions

After ${skillName} has published the accepted Plan and received its strict \`PLAN_SNAPSHOT\`, select only user-confirmed decisions that should constrain future Plans or sessions. Do not copy every Plan section, alternative, task, risk, draft choice, or review finding into the Decision Log. If nothing crosses that durability boundary, write nothing.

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

Do not write an intermediate semantic file. A successful write returns the stored event as JSON. After all write attempts, or immediately when there is nothing durable to write, read the derived active snapshot:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-decision.ts read-active
\`\`\`

If a write or supersede command fails, preserve its actual error and print exactly:

\`\`\`text
Plan published successfully.
Decision Log write failed: <actual error>
\`\`\`

${skillName === "plan-design-review"
        ? "Report the actual error and the affected decision. If the save result is unconfirmed, say so explicitly. The published Plan and Review Log remain valid. Continue with Dashboard, Review Report, Learning, and Handoff. Do not claim an unconfirmed or failed decision was saved."
        : "Then continue to Handoff with the already published Plan. Do not claim the failed decision was saved or invalidate the Plan."}`;
}
