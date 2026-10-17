/**
 * @fileoverview 构建前言中的完成状态与退出说明
 */

/**
 * 生成前言阶段的完成状态与退出说明
 *
 * 由 design-review plan-case ship codex qa qa-only design-consultation autoplan plan-tune plan
 * plan-review review upgrade plan-eng-review design-shotgun codegraph plan-design-review
 * design-html implement 和 learn Skills 消费
 * @returns 完成状态与计划模式退出说明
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

\`\`\`bash
printf '%s' '{"type":"operational","key":"<short-key>","insight":"<one-line description>","confidence":<1-10>,"source":"observed","skill":"<this skill>"}' | bun \${PARAX_ROOT}/bin/parax-learning.ts log
\`\`\`

Exit zero confirms that the command saved the learning. On a non-zero exit, retain the input and
original diagnostic and STOP dependent steps. Use the existing Learning reader to check the same
type, key, and complete content. Report saved or not saved only when the actual result is confirmed;
otherwise report saving as unconfirmed. A limited search with no match does not prove absence.
Keep the original error even when readback confirms saving. Do not automatically repeat the write
or claim that an error rolled it back.
Do not log obvious facts or one-time transient errors. A Skill's own Capture Learnings step still applies.

## Plan Status Footer

\`/plan-review\`, \`/plan-design-review\`, \`/plan-eng-review\`, \`/plan-case-review\`, and \`/codex review\`
include the EXIT PLAN MODE GATE blocking checklist. Before ExitPlanMode, it verifies the unique
\`## PARAX REVIEW REPORT\` is the final second-level section and there is no \`## PARAX CASE REPORT\` node. For operational skills that do not write the Plan report,
this footer is a no-op. Plan changes use the shared staged revision and publication commands.`;
}
