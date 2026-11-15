/**
 * @fileoverview 生成把长期决定写进决定日志的规则
 */

// 长期决定的 JSON 形状、作用范围和写入命令，各入口共用
const DECISION_WRITE = `For each durable decision, serialize this JSON shape as one JSON string, with \`source\` set to \`user\` for a decision the user confirmed or \`agent\` for one you made within the authority the user gave you:

\`\`\`json
{"decision":"...","rationale":"...","alternatives_considered":"...","scope":"repo","source":"<user|agent>","confidence":8}
\`\`\`

Use \`scope:"branch"\` for a decision that applies only to the current branch, or \`scope:"issue"\` with an explicit \`issue\` value for an issue-only decision. In the same Bash call, assign the exact serialized string to \`DECISION_JSON\`, then run:

\`\`\`bash
printf '%s' "$DECISION_JSON" | bun "\${PARAX_ROOT}/bin/parax-decision.ts" write
\`\`\`

When a decision replaces an active row, pass that row's exact id through \`supersede\` instead:

\`\`\`bash
printf '%s' "$DECISION_JSON" | bun "\${PARAX_ROOT}/bin/parax-decision.ts" supersede "<target-id>"
\`\`\`

Pass the serialized JSON straight to the command. A successful write returns the decision event it actually saved, as JSON.`;

// 读取有效快照的命令
const READ_ACTIVE = `\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-decision.ts" read-active
\`\`\``;

/**
 * 生成长期决定的记录规则：plan 在发布后记录，其他入口在 Skill 开始处加入即时规则
 *
 * 由 plan、plan-review 和 plan-design-review 消费
 * @param skillName 记录决定的 Skill 名称
 * @returns 决定记录一节
 */
export function genCaptureDecisions(skillName: string): string {
    if (skillName === "plan") {
        return `## Capture Decisions

After plan has published the accepted Plan and received its strict snapshot (\`PLAN_SNAPSHOT\`), select the decisions that should constrain future Plans or sessions: those the user confirmed and those you made within the authority the user gave you. When the question rules already recorded the same decision in full, reuse that record and its id instead of writing it again. Do not copy every Plan section, alternative, task, risk, draft choice, or review finding into the Decision Log. If nothing crosses that durability boundary, write nothing.

${DECISION_WRITE}

After all write attempts, or immediately when there is nothing durable to write, read the active snapshot:

${READ_ACTIVE}

If readback fails, report the actual error and say the active decisions could not be read back; confirmed writes and the published Plan stay valid, so continue to Handoff. Do not call a readback failure a write failure, and do not call an uncertain result saved.

If a write or supersede command fails, preserve its actual error and print exactly:

\`\`\`text
Plan published successfully.
Decision Log write failed: <actual error>
\`\`\`

Then continue to Handoff with the already published Plan. Do not claim the failed decision was saved or invalidate the Plan.`;
    }
    const summary = skillName === "plan-review"
        ? `

### Plan Review direction summary

After the accepted Plan is published and the Plan Review Ledger is written successfully, write one branch-scoped summary of the settled review direction. It is recorded separately from the durable decisions above:

\`\`\`json
{"decision":"Plan review (<MODE>): <SCOPE_SUMMARY>","rationale":"<VERDICT>","alternatives_considered":"<ALTERNATIVES_CONSIDERED>","scope":"branch","source":"skill","confidence":8}
\`\`\`

Use the actual mode, accepted scope count or held/reduced scope result, final verdict, and alternatives actually compared. Then write it:

\`\`\`bash
if ! printf '%s' "$DECISION_JSON" | bun "\${PARAX_ROOT}/bin/parax-decision.ts" write; then
  printf '%s\\n' 'Decision Log write failed; the published Plan remains valid.' >&2
fi
\`\`\`

Show the command's actual error when it fails. Do not claim the summary was saved and do not roll back, block, or invalidate the already published Plan. Ordinary findings, risks, and tasks stay in their own outputs.`
        : skillName === "plan-eng-review"
            ? "\n\nThe engineering direction summary is a separate record: this skill writes it through the existing generic writer after this run's Ledger succeeds, and it is not one of the durable decisions above."
            : "";
    return `## Capture Decisions

Apply this rule throughout this skill, from its first step: as soon as a durable decision forms — an architecture, scope, tool, or vendor choice that should constrain future work or sessions, or a reversal of an existing durable decision — record it before continuing the current step. This covers decisions the user explicitly confirmed and decisions you made within the authority the user gave you. An explicit confirmation is enough; do not ask for it again. Skip ordinary one-round choices, drafts, unapproved suggestions, and a decision the question rules already recorded in full (reuse that record and its id). Do not record every design option, image approval, or finding as a durable decision. No \`PLAN_FILE\`, \`PLAN_SNAPSHOT\`, or saved artifact is required.

${DECISION_WRITE}

After each write attempt, read the active snapshot:

${READ_ACTIVE}

Continue the current step with the actual result. If writing or readback fails, report the actual error and the affected decision, then continue the current step; do not claim a failed or unconfirmed decision was saved. Image approval, Taste, design-system publication, Plan write-back, and Learning keep their own confirmation, write, and timing rules; the Decision Log never replaces them.${summary}`;
}
