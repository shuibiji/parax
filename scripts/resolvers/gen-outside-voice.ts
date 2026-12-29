/**
 * @fileoverview 构建规划阶段主审后的独立复核流程
 */

import type {BuildContext} from ".";
import {
    genPlanningVoicePass,
    reviewParticipants,
    genPlanningVoicePreflight,
} from "./gen-planning-voice-protocol.ts";

/**
 * 生成规划主审完成后的独立复核规则
 *
 * 由 plan-review 和 plan-eng-review Skills 在主审完成后消费
 * @param ctx 构建上下文
 * @returns 当前规划阶段和宿主的独立复核规则
 */
export function genOutsideVoice(ctx: BuildContext): string {
    if (ctx.skillName !== "plan-review" && ctx.skillName !== "plan-eng-review") {
        throw new Error(`OUTSIDE_VOICE is not defined for skill "${ctx.skillName}"`);
    }

    const {host, local, ask} = reviewParticipants(ctx.hostName);

    if (ctx.skillName === "plan-review") {
        return `## Phase 5: Outside Voice

Share the strict working revision, never a database reference as a file path.

Run this phase only after all accepted Phase 2-4 changes reached the same \`PLAN_TEMP\` and its
latest strict readback is retained as \`PLAN_SNAPSHOT\`. Outside Voice is advisory and an unavailable
output does not block Phase 6.

${genPlanningVoicePreflight(ctx)}

${genPlanningVoicePass(ctx, ctx.skillName)}

Show every substantive outside finding and any disagreement with the primary review. If the user has
already settled an item, report their decision without asking again unless new evidence could change it.
For each item that needs a decision, use ${ask} with four options:
A) accept it and change the Plan; B) keep the current Plan without re-arguing; C) investigate first, then
return to the same question; D) add it to TODOS.md through the Phase 6 TODO proposals.
When asking about a disagreement, include both claims and their evidence in the same question.
Recommend A or B in that question and explain in one sentence why the evidence favors it. Explain what
additional context could change the decision, if relevant. Agreement never authorizes a Plan change.
If a usable outside result has no tension with the primary review, note:
"No review tension — both reviewers agree."

Apply only accepted changes through the same typed base, Failure Modes, Implementation Tasks, and Plan
Direction writers used earlier. Run \`bun "\${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$PLAN_TEMP"\` after each Plan write
and retain the result as \`PLAN_SNAPSHOT\`. Use that snapshot to recheck affected sections and review any
previously skipped section that now applies, following the Phase 4 rules for review depth.
Carry the latest snapshot into Phase 6. Deferred findings join the Phase 6 TODO proposals; rejected
findings do not change formal state.

Set \`outsideVoice\` to \`null\` when the pass is disabled or neither permitted attempt is usable. Otherwise retain host, agent, the actual
\`source\` (\`<agent>-only\` or \`subagent-only\`), distinct \`findings\` count, and
\`consensus_confirmed: 0\` and \`consensus_disagree: 0\` for the Phase 6 strict transaction. \`unavailable\` is display-only and must
not be persisted as an Outside Voice record. Omit \`agent\` if there is no preflight receipt or the receipt has no \`agent\`.

---`;
    }

    const persist = `

**Ledger record.** After handling the usable result, append one Plan-bound machine record.
If no outside result is usable, do not write this record. Substitute the preflight agent, actual single source and
the number of distinct substantive findings shown to the user; both consensus counts are zero. Omit \`agent\` if there is no preflight receipt or the receipt has no \`agent\`.

\`\`\`bash
echo '{"type":"outside-voice","status":"clean|issues_found","plan":"<basename>","phase":"${ctx.skillName}","host":"${host}","agent":"<agent>","source":"<agent>-only|subagent-only","findings":N,"consensus_confirmed":0,"consensus_disagree":0}' | bun "\${PARAX_ROOT}/bin/parax-review-log.ts" write
\`\`\`

\`plan\` is the exact durable \`PLAN_FILE\` basename. \`status\` is \`clean\` when
\`findings\` is zero and \`issues_found\` otherwise, including findings accepted and fixed in this run.
If the write succeeds, use its receipt. If it fails, report the actual diagnostic, explain that the ledger entry could not be confirmed, and continue with the primary review's outputs.`;

    return `## Outside Voice — Independent Challenge

Run this after the phase's complete primary work. The external reviewer receives the latest
strictly read Plan and repository boundary, without primary-review conclusions. Use at most one
usable result: try the selected reviewer first, then a fresh ${local} subagent only if that attempt is unavailable or unusable.

${genPlanningVoicePreflight(ctx)}

${genPlanningVoicePass(ctx, ctx.skillName)}

**Present before deciding.** Surface every substantive tension
with the primary review BEFORE asking anything:

\`\`\`
REVIEW TENSION:
  [Topic]: Primary review said X. Outside voice said Y. Present each technical claim and its
  evidence neutrally, then state what missing context could change the answer.
\`\`\`

Outside findings are advisory — do NOT auto-apply them, even when you agree. Show every substantive
outside finding. If the user has already settled an item, report their decision without asking again
unless new evidence could change it. For each finding or disagreement that needs a decision, use
${ask} with your recommendation and reason:
- A) Accept the outside finding and change the Plan
- B) Keep the current approach without re-arguing
- C) Investigate first, then return to the same question
- D) Record a TODO in TODOS.md

If the user chooses D, save that finding now through the shared TODO add policy unless host Plan Mode prohibits root TODOS.md writes, in which case retain the approval for the post-exit add and state that it is pending. When written now, report the returned item ID, state, and write result on success, or follow that policy's write-failure instructions and report the actual error.

Agreement with the outside voice is evidence, not permission to act — the user decides.
If a usable outside result has no tension with the primary review, note: "No review tension — both reviewers agree."
If no usable outside result exists, report that and do not claim outside evidence.${persist}`;
}
