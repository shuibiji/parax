/**
 * @fileoverview 生成前言结尾的完成状态、经验记录和计划评审收尾检查
 */

/**
 * 按前言等级和入口生成完成状态及收尾指引
 * @param tier 前言等级
 * @param skillName 当前 Skill 名称
 * @returns 收尾指引
 */
export function genCompletionStatus(tier: number, skillName: string): string {
    if (tier <= 1) {
        return `## Completion Status Protocol

Report the actual result using one status. For **DONE**, give evidence that the work is complete. For **DONE_WITH_CONCERNS**, say what you completed and list the remaining concerns. For **BLOCKED**, explain what stopped the work and what you tried. For **NEEDS_CONTEXT**, name the information you still need.`;
    }
    const learningExample = ["context-save", "context-restore", "learn", "codex"].includes(skillName)
        ? `For each finding, send one completed JSON record on stdin. Choose the source and confidence that match the evidence.

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-learning.ts" log <<'JSON'
{"type":"operational","key":"short-key","insight":"One-line description of the finding","confidence":8,"source":"observed","skill":"${skillName}"}
JSON
\`\`\``
        : `Use this skill's Capture Learnings example to record each finding. If the example is in a review section that this run skips, use just its logging example.`;
    return `## Completion Status Protocol

Report one status:
- **DONE**: The requested work is complete. Give the evidence.
- **DONE_WITH_CONCERNS**: The work is complete. List the remaining concerns.
- **BLOCKED**: Say what stopped the work and what you tried.
- **NEEDS_CONTEXT**: Say exactly what information is missing.

For a read-only review, cite what you inspected. To report that behavior works, give the relevant execution result: a test run, command exit status, API response, or QA observation. Say which checks you did not run. If part of the task is blocked, finish the independent work and report what stopped the rest.

## Operational Self-Improvement

Before you finish, review this session for durable learnings. Do this every time. Look for a project quirk, command fix, pitfall, or pattern that would save at least five minutes in a future session. Record each such finding once. Skip obvious facts and one-time errors. If the review finds none, write "No durable learnings this session" in the completion summary.

${learningExample}

If you already tried to log a finding this session, use that result instead of logging it again. Report a learning as saved only if the command exits with code 0. If it fails, report the actual error, skip that optional record, and continue with independent work.

## Plan Status Footer

If this skill includes an EXIT PLAN MODE GATE, follow its conditions before leaving plan mode.`;
}
