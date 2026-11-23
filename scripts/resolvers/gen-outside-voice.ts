/**
 * @fileoverview 构建规划阶段主审后的独立复核流程
 */

import type {BuildContext} from ".";
import {
    genPlanningVoicePass,
    genPlanningVoicePreflight,
    type PlanningVoicePhase,
} from "./gen-planning-voice-protocol.ts";

// 支持独立复核的 Skill 与规划阶段映射
const PHASES: Partial<Record<string, PlanningVoicePhase>> = {
    "plan-review": "plan-review",
    "plan-eng-review": "plan-eng-review",
};

/**
 * 生成规划主审完成后的独立复核规则
 *
 * 由 plan-review 和 plan-eng-review Skills 在主审完成后消费
 * @param ctx 构建上下文
 * @returns 当前规划阶段和宿主的独立复核规则
 */
export function genOutsideVoice(ctx: BuildContext): string {
    const phase = PHASES[ctx.skillName];
    if (!phase || !Object.hasOwn(PHASES, ctx.skillName)) {
        throw new Error(`OUTSIDE_VOICE is not defined for skill "${ctx.skillName}"`);
    }

    if ((ctx.hostName ?? "claude") === "codex") {
        return "";
    }

    if (phase === "plan-review") {
        return `## Phase 5: Outside Voice

Run this phase only after all accepted Phase 2-4 changes reached the same \`PLAN_TEMP\` and its
latest strict readback is retained as \`PLAN_SNAPSHOT\`. Outside Voice is advisory and an unavailable
output does not block Phase 6.

${genPlanningVoicePreflight(ctx)}

${genPlanningVoicePass(ctx, phase)}

Show every substantive outside finding and any disagreement with the primary review. If the user has
already settled an item, report their decision without asking again unless new evidence could change it.
For each item that needs a decision, use AskUserQuestion with four options:
A) accept it and change the Plan; B) keep the current Plan without re-arguing; C) investigate first, then
return to the same question; D) add it to TODOS.md through the Phase 6 TODO proposals.
When asking about a disagreement, include both claims and their evidence in the same question.
Recommend A or B in that question and explain in one sentence why the evidence favors it. Explain what
additional context could change the decision, if relevant. Agreement never authorizes a Plan change.
If a usable outside result has no tension with the primary review, note:
"No review tension — both reviewers agree."

Apply only accepted changes through the same typed base, Failure Modes, Implementation Tasks, and Plan
Direction writers used earlier. Run \`parax-plan.ts read-revision "$PLAN_TEMP"\` after each Plan write
and retain the result as \`PLAN_SNAPSHOT\`. Use that snapshot to recheck affected sections and review any
previously skipped section that now applies, following the Phase 4 rules for review depth.
Carry the latest snapshot into Phase 6. Deferred findings join the Phase 6 TODO proposals; rejected
findings do not change formal state.

Set \`outsideVoice\` to \`null\` when the pass is disabled or neither permitted attempt is usable. Otherwise retain exactly the actual
\`source\` (\`codex-only\` or \`subagent-only\`), distinct \`findings\` count, and
\`consensus_confirmed: 0\` and \`consensus_disagree: 0\` for the Phase 6 strict transaction. \`unavailable\` is display-only and must
not be persisted as an Outside Voice record.

---`;
    }

    const persist = `

**Ledger record.** After handling the usable result, append one Plan-bound machine record.
If no outside result is usable, do not write this record. Substitute the actual single source and
the number of distinct substantive findings shown to the user; both consensus counts are zero.

\`\`\`bash
echo '{"type":"outside-voice","status":"clean|issues_found","plan":"<basename>","phase":"${ctx.skillName}","source":"codex-only|subagent-only","findings":N,"consensus_confirmed":0,"consensus_disagree":0}' | bun "\${PARAX_ROOT}/bin/parax-review-log.ts" write
\`\`\`

\`plan\` is the exact durable \`PLAN_FILE\` basename. \`status\` is \`clean\` when
\`findings\` is zero and \`issues_found\` otherwise, including findings accepted and fixed in this run.
If the write succeeds, use its receipt. On failure, keep the input and diagnostic.
If either attempt fails to acquire the write lock with exit 1, report the original error and state that this run was not recorded, even if an older
record has identical values. Pause only steps that depend on this record.
For other write failures, use \`read\` to match the exact Plan, phase, commit, and all semantic values.
Retry the same input at most once, and only if the first read confirms the record was not saved.
If the retry fails for another reason, read back once more without writing again. Use a record confirmed by either read
without appending it again. If the record is still missing or its status is unknown, report that outcome
and pause only steps that depend on this record.`;

    return `## Outside Voice — Independent Challenge

Run this after the phase's complete primary work. The external reviewer receives the latest
strictly read Plan and repository boundary, without primary-review conclusions. Use at most one
usable external result: Codex first, a fresh Claude only when Codex cannot return a usable result.

${genPlanningVoicePreflight(ctx)}

${genPlanningVoicePass(ctx, phase)}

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
AskUserQuestion with your recommendation and reason:
- A) Accept the outside finding and change the Plan
- B) Keep the current approach without re-arguing
- C) Investigate first, then return to the same question
- D) Record a TODO in TODOS.md

If the user chooses D, use the shared TODO add policy now for that finding. Report the returned item ID,
state, and write result on success. If it fails, follow that policy’s write-failure instructions and
report the actual error.

Agreement with the outside voice is evidence, not permission to act — the user decides.
If a usable outside result has no tension with the primary review, note: "No review tension — both reviewers agree."
If no usable outside result exists, report that and do not claim outside evidence. If the user
chooses B, keep the current approach without re-arguing.${persist}`;
}
