/**
 * @fileoverview 构建 Plan Review 的 Plan Direction 写入和规格复核规则
 */

import type {BuildContext} from ".";

/**
 * 生成两个宿主共用规则的 Plan Direction 规格复核流程
 * @param hostName 构建目标宿主
 * @returns 最多三轮的独立规格复核、结果摘要和统计写入规则
 */
function specReview(hostName: string): string {
    const dispatch = hostName === "codex"
        ? `dispatch one reviewer with \`spawn_agent\`: pass the review prompt as \`message\` and set
\`fork_turns: "none"\` so it starts with a fresh context, then collect its terminal result with
\`wait_agent\``
        : "dispatch one fresh Claude with the Agent tool";
    return `### Spec Review

After the first strict readback, ${dispatch}. Give that reviewer only the exact \`PLAN_DIRECTION\`
content and ask it to check completeness, consistency, clarity, scope, and implementability. Require
numbered issues, a specific correction for each issue, and a final \`Quality score: N/10\`. The
reviewer is read-only and cannot call a writer or edit the artifact.

Run at most three review rounds. After each usable response:

1. Fix wording, missing detail, or internal contradiction only when doing so preserves every Proposal,
   Effort, Decision, Accepted, Deferred, Skipped, and Vision decision already made by the user.
2. Return any scope or direction change to this session and ask the user through one AskUserQuestion per
   issue. Never let the reviewer silently change the meaning.
3. When an accepted correction changes the artifact, update the complete semantic JSON with the Write
   tool, run the same \`parax-plan-direction.ts write\` command, strictly read the returned path again,
   and dispatch a new reviewer the same way for the next round.

Stop early when no issue remains. If two consecutive rounds report the same unresolved issue, or the
third round still reports issues, stop the loop and write the remaining issues into
\`reviewerConcerns\` in the complete semantic JSON with the Write tool, then run the same
\`parax-plan-direction.ts write\` command and strictly read the returned path; do not run a further
round. \`## Reviewer Concerns\` appears only when the final
issue list is non-empty. A failed, timed-out, unavailable, or empty reviewer response does not block
Plan Review: show \`Spec Review unavailable\`, keep the last strictly read Plan Direction and the
results of the usable rounds so far, and continue without inventing a review result.

When the loop ends, tell the user how many rounds ran, how many issues were found and fixed, and the
final quality score. With no usable round, say only that Spec Review was unavailable. Show the
reviewer's full output only when the user asks for it.

After one or more usable rounds, stage one closed metrics object with the Write tool in the ParaX
temporary directory. Supply only these fields in this order:

\`\`\`json
{"iterations":2,"issues_found":4,"issues_fixed":3,"remaining":1,"quality_score":8}
\`\`\`

\`iterations\` is 1-3; \`issues_found\`, \`issues_fixed\`, and \`remaining\` are non-negative integers;
\`quality_score\` is 1-10. Count distinct issues across the usable rounds and use the final usable quality
score. Then write the statistic:

\`\`\`bash
: "\${SPEC_REVIEW_INPUT:?set SPEC_REVIEW_INPUT to the staged JSON path}"
if SPEC_REVIEW_RESULT=$(bun "\${PARAX_ROOT}/bin/parax-spec-review.ts" write plan-review \\
  "$PLAN_FILE" "$SPEC_REVIEW_INPUT" 2>&1); then
  printf '%s\\n' "$SPEC_REVIEW_RESULT"
  rm -f -- "$SPEC_REVIEW_INPUT"
else
  SPEC_REVIEW_STATUS=$?
  printf 'Spec Review metrics unavailable: %s\\n' "$SPEC_REVIEW_RESULT" >&2
  printf 'Spec Review metrics exit: %s\\n' "$SPEC_REVIEW_STATUS" >&2
fi
\`\`\`

TypeScript generates \`skill\`, \`ts\`, and the Plan basename, writes
\`\${PARAX_STATE_ROOT:-$HOME/.parax}/analytics/spec-review.jsonl\` with private canonical JSONL, and
strictly reads it back. Standalone Plan Review never writes \`via\`. This write is best-effort: invalid
input or a write failure reports the actual error and preserves the staged input for diagnosis. A failed
exit does not prove that no record was saved; report saving as unconfirmed and do not automatically
append the input again. The error does not affect Plan Direction,
the formal Plan, Outside Voice, Ledger, Dashboard, or Review Report.`;
}

/**
 * 生成 Plan Direction 的固定产物和归档规则
 *
 * 由 plan-review 的范围阶段消费，两个宿主按同一规则执行规格复核
 * @param ctx 构建上下文
 * @returns Plan Direction 写入、读取、归档和规格复核规则
 */
export function genPlanDirection(ctx: BuildContext): string {
    return `### Plan Direction artifact

Run this section only for \`SCOPE_EXPANSION\` and \`SELECTIVE_EXPANSION\`. \`HOLD_SCOPE\` and
\`SCOPE_REDUCTION\` never create, update, read, or archive a Plan Direction during this phase.

First ask TypeScript for archive candidates:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-plan-direction.ts" archive-candidates || exit $?
\`\`\`

A candidate is eligible only when it is older than 30 days or its recorded branch is merged or deleted.
The command only lists candidates. Present each candidate and its reasons through a separate
AskUserQuestion. Run \`parax-plan-direction.ts archive "<exact-path>"\` only after the user explicitly
approves that exact move. Never archive automatically, delete an artifact, or overwrite an existing
same-name file in \`archive/\`.

Create one complete semantic JSON object with the Write tool in a unique file under
\`\${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/\`. Use exactly these fields, with no others:

\`\`\`json
{
  "featureName": "...",
  "featureSlug": "lowercase-kebab-case",
  "mode": "SCOPE_EXPANSION",
  "vision": {
    "tenXCheck": "...",
    "platonicIdeal": "..."
  },
  "scopeDecisions": [
    {
      "proposal": "...",
      "effort": "M",
      "decision": "ACCEPTED",
      "reasoning": "..."
    }
  ],
  "reviewerConcerns": []
}
\`\`\`

Use \`SCOPE_EXPANSION | SELECTIVE_EXPANSION\` for \`mode\`; Proposal effort is only \`S | M | L\`;
and Decision is only \`ACCEPTED | DEFERRED | SKIPPED\`. \`platonicIdeal\` is a non-empty string only
for \`SCOPE_EXPANSION\` and must be \`null\` for \`SELECTIVE_EXPANSION\`. \`featureName\`, \`featureSlug\`,
every \`proposal\` and \`reasoning\`, and every reviewer concern are each one non-empty line; \`tenXCheck\`
and a non-null \`platonicIdeal\` are non-empty and contain no Markdown headings. Initially use an empty
\`reviewerConcerns\` array. Accepted and Deferred lists are derived from \`scopeDecisions\`; do not
supply duplicate lists or fixed Markdown.

Write and strictly read the artifact:

\`\`\`bash
: "\${PLAN_DIRECTION_INPUT:?set PLAN_DIRECTION_INPUT to the staged JSON path}"
PLAN_DIRECTION_LINE=$(bun "\${PARAX_ROOT}/bin/parax-plan-direction.ts" write "$PLAN_DIRECTION_INPUT") || exit $?
printf '%s\\n' "$PLAN_DIRECTION_LINE"
PLAN_DIRECTION=\${PLAN_DIRECTION_LINE#PLAN_DIRECTION=}
bun "\${PARAX_ROOT}/bin/parax-plan-direction.ts" read "$PLAN_DIRECTION" || exit $?
\`\`\`

TypeScript generates the date, current Branch, Repo, Mode display, fixed Markdown, and exact path under
\`\${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/plan-directions/\`. Rewriting the same feature slug
on the same day atomically replaces that active file; a later date creates a new file and preserves
history. Retain the writer's exact \`PLAN_DIRECTION\` path for this run. On a later invocation,
\`parax-plan-direction.ts latest\` finds the newest strict artifact matching the current Repo and Branch.
Do not reconstruct the path, add a Plan field, bind the artifact one-to-one to \`PLAN_FILE\`, or copy it
to the repository. Remove \`PLAN_DIRECTION_INPUT\` only after the final write and strict read succeed.

If a Plan Direction query, archive, write, or strict read fails, report the actual error and stop steps
that depend on that result. Keep existing inputs and diagnostics. A failed write or move may already
have changed files; report the actual saved state when it is established, otherwise say saving is
unconfirmed.

${specReview(ctx.hostName ?? "claude")}`;
}
