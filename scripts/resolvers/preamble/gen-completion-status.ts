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
Completion requires evidence from actual execution: run tests and commands, inspect process exits
and API responses, exercise the relevant behavior and failure paths, and record final QA results.

Escalate after 3 failed attempts, uncertain security-sensitive changes, or scope
you cannot verify. Format: \`STATUS\`, \`REASON\`, \`ATTEMPTED\`, \`RECOMMENDATION\`.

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

Exit zero confirms that the command saved the learning. On a non-zero exit, retain the input and
original diagnostic and STOP dependent steps. Use the existing Learning reader to check the same
type, key, and complete content. Report saved or not saved only when the actual result is confirmed;
otherwise report saving as unconfirmed. A limited search with no match does not prove absence.
Keep the original error even when readback confirms saving. Do not automatically repeat the write
or claim that an error rolled it back.
Do not log obvious facts or one-time transient errors. A Skill's own Capture Learnings step still applies.

## Plan Status Footer

Skills that run plan reviews (\`/parax-plan-review\`, \`/parax-plan-design-review\`, \`/parax-plan-eng-review\`,
\`/parax-plan-case-review\`, and \`/parax-codex review\`) include the EXIT PLAN MODE GATE blocking checklist at
the end of the skill. Before ExitPlanMode, it verifies that the final second-level section of the
Plan file is the unique \`## PARAX REVIEW REPORT\`. Skills that do not run plan reviews have no
review report to verify; this footer is a no-op for them. Writing the Plan file is the one change to
project files allowed in plan mode.`;
}
