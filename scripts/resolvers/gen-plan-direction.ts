/**
 * @fileoverview 构建 Plan Review 的 Plan Direction 写入和规格复核规则
 */

import type {BuildContext} from ".";
import {reviewParticipants} from "./gen-planning-voice-protocol.ts";

/**
 * 生成三家宿主共用规则的 Plan Direction 规格复核流程
 * @param hostName 构建目标宿主
 * @returns 最多三轮的独立规格复核、结果摘要和统计写入规则
 */
function specReview(hostName: string): string {
    let dispatch: string;
    if (hostName === "agy") {
        dispatch = `dispatch one read-only reviewer with \`invoke_subagent\` in a fresh context. Save its ID and wait for that reviewer's terminal result. On \`send_message\` or an event wake-up, check the ID and completion state. Progress and a wait timeout leave the same review pending; do not start another round`;
    } else if (hostName === "codex") {
        dispatch = `dispatch one reviewer with \`spawn_agent\`: pass the review prompt as \`message\` and set
\`fork_turns: "none"\` so it starts with a fresh context, then collect its terminal result with
\`wait_agent\``;
    } else {
        dispatch = "dispatch one fresh Claude with the Agent tool";
    }
    return `### Spec Review

After the first strict readback, ${dispatch}. Give that reviewer only the exact \`PLAN_DIRECTION\`
content and ask it to check completeness, consistency, clarity, scope, and implementability. For each
dimension, ask for \`PASS\` or numbered issues with a specific correction. Ask the reviewer to finish
with an overall \`Quality score: N/10\`, where N is an integer from 1 to 10. The reviewer is read-only
and cannot call a writer or edit the artifact.

Run at most three review rounds. After each usable response:

1. Fix wording, missing detail, or internal contradiction only when doing so preserves every Proposal,
   Effort, Decision, Accepted, Deferred, Skipped, and Vision decision already made by the user.
2. Ask the user about each new scope or direction change through one ${reviewParticipants(hostName).ask} per issue.
   Honor decisions already made, including decisions to defer or skip a proposal.
3. End the loop if the reviewer reports no issues, no accepted correction changes the document,
   two consecutive rounds report the same unresolved issue, or this is the third round. Apply accepted corrections to the
   fields they affect. If the loop ends, also list any remaining issues in \`reviewerConcerns\`.
4. If the content changed, use the host's file editor to update the complete semantic JSON once, run the same
   \`parax-plan-direction.ts write\` command, and strictly read the returned direction ID. Otherwise keep the
   last strict readback. Dispatch another reviewer only if the loop continues, using the updated content.

\`## Reviewer Concerns\` appears only when the final issue list is non-empty. A failed, timed-out,
unavailable, or empty reviewer response does not block Plan Review: show \`Spec Review unavailable\`,
keep the last strictly read Plan Direction and the results of the usable rounds so far, and continue
without inventing a review result.

When the loop ends, report how many rounds ran and how many issues were found and fixed. Keep usable
findings even when a round has no score. Report the last score actually given and its round, or say
that no score was available. With no usable round, say only that Spec Review was unavailable.
Show the reviewer's full output only when the user asks for it.

If any required metric is unknown, skip the statistic without asking for another review. Otherwise,
after one or more usable rounds, stage one metrics object with the host's file editor in the ParaX temporary
directory. Supply exactly these five fields in any order:

\`\`\`json
{"iterations":2,"issues_found":4,"issues_fixed":3,"remaining":1,"quality_score":8}
\`\`\`

\`iterations\` counts usable rounds (1-3); \`issues_found\`, \`issues_fixed\`, and \`remaining\` are
non-negative integers. Count distinct issues across the usable rounds. Use the most recent integer
score from 1 to 10 for \`quality_score\`. If none was given, skip the statistic.
If staging fails, report the error and tell the user that no statistic was written. Otherwise run:

\`\`\`bash
: "\${SPEC_REVIEW_INPUT:?set SPEC_REVIEW_INPUT to the staged JSON path}"
if SPEC_REVIEW_RESULT=$(bun "\${PARAX_ROOT}/bin/parax-spec-review.ts" write plan-review \\
  "$PLAN_FILE" "$SPEC_REVIEW_INPUT" 2>&1); then
  printf '%s\\n' "$SPEC_REVIEW_RESULT"
  rm -f -- "$SPEC_REVIEW_INPUT" || printf 'Spec Review metrics saved; input cleanup failed: %s\\n' "$SPEC_REVIEW_INPUT" >&2
else
  SPEC_REVIEW_STATUS=$?
  printf 'Spec Review metrics unavailable: %s\\n' "$SPEC_REVIEW_RESULT" >&2
  printf 'Spec Review metrics exit: %s\\n' "$SPEC_REVIEW_STATUS" >&2
fi
\`\`\`

TypeScript generates \`skill\`, \`ts\`, and the Plan basename, adds one \`spec-review\` row to the project \`parax_reviews\` table and returns its \`record\`.
This statistic never includes \`via\`. This write is best-effort. If the writer fails, report its error,
keep the input, and continue without automatically retrying the write.`;
}

/**
 * 生成 Plan Direction 的固定产物和归档规则
 *
 * 由 plan-review 的范围阶段消费，三家宿主按同一规则执行规格复核
 * @param ctx 构建上下文
 * @returns Plan Direction 写入、读取、归档和规格复核规则
 */
export function genPlanDirection(ctx: BuildContext): string {
    return `### Plan Direction artifact

Run this section only in \`SCOPE_EXPANSION\` or \`SELECTIVE_EXPANSION\`, after the user has decided
which expansion proposals to accept, defer, or skip. \`HOLD_SCOPE\` and
\`SCOPE_REDUCTION\` never create, update, read, or archive a Plan Direction during this phase.

First ask TypeScript for archive candidates:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-plan-direction.ts" archive-candidates || exit $?
\`\`\`

A candidate is eligible only when it is older than 30 days or its recorded branch is merged or deleted.
The command only lists candidates. Present each candidate and its reasons through a separate
${reviewParticipants(ctx.hostName).ask}. Run \`parax-plan-direction.ts archive "<direction-id>"\` only after the user explicitly
approves that direction ID. Never archive automatically, delete a direction, or overwrite an archived direction.

Derive \`featureSlug\` from the feature in the Plan under review. Reuse that slug when updating the same feature.
Create one complete semantic JSON object with the host's file editor in a unique file under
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

TypeScript generates the date, current Branch, Repo, Mode display, fixed Markdown, and a direction ID in \`parax_plan_directions\`. Rewriting the same feature slug
on the same day updates that active row; a later date creates a new row and preserves
history. Retain the writer's exact \`PLAN_DIRECTION\` ID for this run. To read a previous direction
by ID, including an archive ID returned by \`PLAN_DIRECTION_ARCHIVED\`, run
\`parax-plan-direction.ts read <id>\` directly for the full Markdown. If no ID was supplied, use
\`parax-plan-direction.ts latest\` to find the newest active direction matching the current Repo and
Branch. For \`PLAN_DIRECTION=<id>\`, run \`parax-plan-direction.ts read <id>\` with that ID. For
\`PLAN_DIRECTION=none\`, continue without a direction document.
Do not reconstruct the ID, add a Plan field, bind the artifact one-to-one to \`PLAN_FILE\`, or copy it
to the repository. Remove \`PLAN_DIRECTION_INPUT\` only after the final write and strict read succeed.

If a Plan Direction query, archive, write, or strict read fails, report the actual error and stop steps
that depend on that result. Keep existing inputs and diagnostics.

${specReview(ctx.hostName ?? "claude")}`;
}
