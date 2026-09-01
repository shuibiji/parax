/*
 * @fileoverview 构建 Plan 发布后记录长期决定的规则
 */

/**
 * 生成 Plan 发布阶段使用的长期决定记录规则
 *
 * 在 Skill 模板渲染阶段生成并由 Plan 消费，确保只有正式发布并严格读回后的长期决定进入项目日志
 * @param skillName 记录决定的 Skill 名称
 * @returns 决定筛选、写入和失败报告规则
 */
export function genCaptureDecisions(skillName: string): string {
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

Then continue to Handoff with the already published Plan. Do not claim the failed decision was saved or invalidate the Plan.`;
}
