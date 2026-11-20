/**
 * @fileoverview 生成把长期决定写进决定日志的规则
 */

// 长期决定的 JSON 形状、作用范围和写入命令，各入口共用
const DECISION_WRITE = `For each durable decision, send one JSON object to the writer on stdin. Set \`source\` to \`user\` for a decision the user confirmed or \`agent\` for one you made within the authority the user gave you. Use these fields:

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

A successful write or replacement returns the saved event and its id. If the outcome is unclear, do not automatically write again or use an older entry with the same text as confirmation.`;

// 各入口共用的决定回读规则
const READ_ACTIVE = `\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-decision.ts" read-active
\`\`\`

Report any diagnostics on stderr, even when the read succeeds. On success, use the JSON array to check the relevant records; the snapshot includes active decisions from across the project. If the command fails or stdout is not a JSON array, explain why the snapshot could not be read. A readback error does not undo a confirmed write.`;

/**
 * 生成长期决定的记录规则：plan 在发布后记录，其他入口在决定形成时记录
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

If a write or supersede command fails, preserve its actual error and print exactly:

\`\`\`text
Plan published successfully.
Decision Log write failed: <actual error>
\`\`\`

Continue with any remaining decisions. After all write attempts, or immediately when there is nothing durable to write, read the active snapshot:

${READ_ACTIVE}

Keep the published Plan. For a standalone Plan, continue to Handoff. If another workflow called Plan, finish the applicable post-publication steps and return the published Plan path and snapshot to the caller.`;
    }
    const summary = skillName === "plan-review"
        ? `

### Plan Review direction summary

After the accepted Plan is published and the Plan Review Ledger is written successfully, write one branch-scoped summary of the settled review direction. It is recorded separately from the durable decisions above.

Fill in the fields below with this run's mode, scope outcome, final verdict, and alternatives actually compared. For the scope, give the accepted count or say what was held or cut. Serialize the completed object as one line of JSON and pass it directly to the writer:

\`\`\`bash
if ! bun "\${PARAX_ROOT}/bin/parax-decision.ts" write <<'JSON'
{"decision":"Plan review (<MODE>): <SCOPE_SUMMARY>","rationale":"<VERDICT>","alternatives_considered":"<ALTERNATIVES_CONSIDERED>","scope":"branch","source":"skill","confidence":8}
JSON
then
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

Report any write error. If a write or readback fails, identify the affected decision and continue the current step. Image approval, Taste, design-system publication, Plan write-back, and Learning keep their own confirmation, write, and timing rules; the Decision Log never replaces them.${summary}`;
}
