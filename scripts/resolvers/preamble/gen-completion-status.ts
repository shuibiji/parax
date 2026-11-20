/**
 * @fileoverview 生成前言结尾的完成状态、经验记录和计划评审收尾检查
 */

/**
 * 生成完成状态、经验记录和计划评审收尾检查三节
 * @returns 三节规则
 */
export function genCompletionStatus(): string {
    return `## Completion Status Protocol

When completing a skill workflow, report status using one of:
- **DONE** — completed with evidence.
- **DONE_WITH_CONCERNS** — completed, but list concerns.
- **BLOCKED** — cannot proceed; state blocker and what was tried.
- **NEEDS_CONTEXT** — missing info; state exactly what is needed.

Written code proves only that code exists. A test file proves only that a test was written.
For a read-only review, cite what you inspected. To report that behavior works, cite a relevant
execution result, such as a passing test for the affected path, a command's exit status, an API
response, or a QA observation.

Escalate after 3 consecutive failed attempts. Also escalate if you are unsure about a
security-sensitive change or cannot verify part of the requested scope. Format: \`STATUS\`, \`REASON\`, \`ATTEMPTED\`, \`RECOMMENDATION\`.

## Operational Self-Improvement

Before completing, review the session for durable learnings and log each one. This step always runs;
it does not depend on something feeling noteworthy. A durable learning is a project quirk, command fix,
pitfall, or pattern that would save 5+ minutes in a future session. If the review finds none, state
"No durable learnings this session" in the completion summary.

Serialize the whole learning record as JSON and send it unchanged through standard input.
When using the printf pipeline below, shell-quote the serialized JSON as one argument.
JSON escaping alone is not shell quoting. Preserve the learning text exactly; never paste it raw into the shell command.

\`\`\`bash
printf '%s' '{"type":"operational","key":"<short-key>","insight":"<one-line description>","confidence":<1-10>,"source":"observed","skill":"<this skill>"}' | bun "\${PARAX_ROOT}/bin/parax-learning.ts" log
\`\`\`

If the command exits with status 0, mention the saved learning in the completion summary. If logging fails, report the actual error,
skip this optional record, and continue independent work with the results already obtained.
Do not log obvious facts or one-time transient errors. A Skill's own Capture Learnings step still applies.

## Plan Status Footer

If this invocation has no selected Plan, skip the exit check. With a selected Plan,
\`/parax-plan-review\`, \`/parax-plan-design-review\`, \`/parax-plan-eng-review\`, and \`/parax-plan-case-review\`
must pass the EXIT PLAN MODE GATE before calling ExitPlanMode. \`/parax-codex\` uses the same gate only
after it publishes an authorized report to the selected Plan. Other skills skip this check.
Writing the Plan file is the one change to
project files allowed in plan mode.`;
}
