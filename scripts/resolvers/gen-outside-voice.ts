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

Display the single usable output without dropping substantive findings. Present every substantive
outside finding and tension with the primary review through its own AskUserQuestion with four options:
A) accept it and change the Plan; B) keep the current Plan without re-arguing; C) investigate first, then
return to the same question; D) add it to TODOS.md through the Phase 6 TODO proposals. Agreement never
authorizes a Plan change.

Apply only accepted changes through the same typed base, Failure Modes, Implementation Tasks, and Plan
Direction writers used earlier. Re-run every completed section affected by new content. Run
\`parax-plan.ts read-revision "$PLAN_TEMP"\` after every Plan writer and again before Phase 6, retaining
the latest result as \`PLAN_SNAPSHOT\`. Deferred findings join the Phase 6 TODO proposals; rejected
findings do not change formal state.

For an interrupted Phase 5, do not reuse an incomplete result or present an old output as current
evidence. A new invocation uses the same Codex-first, Claude-only-on-failure rule; do not automatically retry this run. Do not add a checkpoint, recovery queue,
or persisted retry state. Remove prompt files only after the attempted calls and accepted changes have
been handled.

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
echo '{"type":"outside-voice","status":"clean|issues_found","plan":"<basename>","phase":"${ctx.skillName}","source":"codex-only|subagent-only","findings":N,"consensus_confirmed":0,"consensus_disagree":0}' | bun \${PARAX_ROOT}/bin/parax-review-log.ts write
\`\`\`

\`plan\` is the exact durable \`PLAN_FILE\` basename. \`status\` is \`clean\` when
\`findings\` is zero and \`issues_found\` otherwise, including findings accepted and fixed in this run.
If the write exits nonzero, retain its input and diagnostic and pause dependent steps. Use the existing
\`read\` command to check the exact Plan, phase, commit, and complete semantic values; a failed exit does
not prove that nothing was saved. If the record is confirmed saved, use it without appending again. Only if
it is confirmed not saved, retry the same input once; if that retry fails, read back once more and STOP
without retrying again. If reading fails, values conflict, or the result cannot be confirmed, STOP and
report that saving is unconfirmed. Do not claim a rollback.
When running under autoplan, skip this record because autoplan owns its phase records.`;

    const artifactHandling = `

**No document write.** Keep these findings in the conversation and ledger only. Do NOT write or
edit any \`## Independent Review Evidence\` section in plan.md here; plan creation owns that section.`;

    return `## Outside Voice — Independent Challenge

Run this after the phase's complete primary work. The external reviewer receives the latest
strictly read Plan and repository boundary, without primary-review conclusions. Use at most one
usable external result: Codex first, a fresh Claude only when Codex cannot return a usable result.

${genPlanningVoicePreflight(ctx)}

${genPlanningVoicePass(ctx, phase)}

**Present before deciding.** Show the full usable result and surface every substantive tension
with the primary review BEFORE asking anything:

\`\`\`
REVIEW TENSION:
  [Topic]: Primary review said X. Outside voice said Y. Present each technical claim and its
  evidence neutrally, then state what missing context could change the answer.
\`\`\`

Outside findings are advisory — do NOT auto-apply them, even when you agree. For every substantive
outside finding and every tension with the primary review, use AskUserQuestion with your recommendation
and reason:
- A) Accept the outside finding and change the Plan
- B) Keep the current approach without re-arguing
- C) Investigate first, then return to the same question
- D) Record a TODO in TODOS.md

If the user chooses D, the option label is not the action. Immediately execute the shared TODO policy that follows this section for that exact finding, then report the returned item ID and write result. Skip writes nothing. If the command fails, preserve its input and error, pause dependent steps, and use the shared TODO policy's existing \`check\` to confirm the actual saved state. A non-zero exit alone does not prove no write occurred; do not repeat an item already confirmed saved.

Agreement with the outside voice is evidence, not permission to act — the user decides.
If no usable outside result exists, report that and do not claim outside evidence. If the user
chooses B, keep the current approach without re-arguing.${artifactHandling}${persist}`;
}
