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
    if (!phase) {
        throw new Error(`OUTSIDE_VOICE is not defined for skill "${ctx.skillName}"`);
    }

    if (phase === "plan-review") {
        return `## Phase 5: Outside Voice

Run this phase only after all accepted Phase 2-4 changes reached the same \`PLAN_TEMP\` and its
latest strict readback is retained as \`PLAN_SNAPSHOT\`. Outside Voice is advisory and an unavailable
output does not block Phase 6.

${genPlanningVoicePreflight(ctx)}

${genPlanningVoicePass(ctx, phase)}

Display every usable output without dropping substantive findings. Deduplicate the findings shown to
the user, but keep every critical issue raised by only one output visible. Present every substantive
outside finding and cross-model tension through its own AskUserQuestion. The user decides whether to
accept it, keep the current Plan, investigate further, or defer it. Agreement never authorizes a Plan
change.

Apply only accepted changes through the same typed base, Failure Modes, Implementation Tasks, and Plan
Direction writers used earlier. Re-run every completed section affected by new content. Run
\`parax-plan.ts read-revision "$PLAN_TEMP"\` after every Plan writer and again before Phase 6, retaining
the latest result as \`PLAN_SNAPSHOT\`. Deferred findings join the Phase 6 TODO proposals; rejected
findings do not change formal state.

For an interrupted Phase 5, do not reuse an incomplete result or present an old output as current
evidence. A rerun executes Claude first and Codex second again. Do not add a checkpoint, recovery queue,
or persisted retry state. Remove prompt files only after the attempted calls and accepted changes have
been handled.

Set \`outsideVoice\` to \`null\` when neither output is usable. Otherwise retain exactly the actual
\`source\`, deduplicated \`findings\` count, \`consensus_confirmed\`, and
\`consensus_disagree\` for the Phase 6 strict transaction. \`unavailable\` is display-only and must
not be persisted as an Outside Voice record.

---`;
    }

    const persist = `

**Ledger record.** After the pass completes, append one machine record. Substitute the actual
source and consensus counts; a single usable voice or a Codex-host run uses zero for both counts.

\`\`\`bash
echo '{"type":"outside-voice","status":"clean|issues_found","source":"codex+subagent|codex-only|subagent-only|unavailable","phase":"${ctx.skillName}","consensus_confirmed":N,"consensus_disagree":N}' | bun \${PARAX_ROOT}/bin/parax-review-log.ts write
\`\`\`

\`status\` is \`clean\` only when no unresolved finding remains. When running under autoplan,
skip this record because autoplan owns its phase records.`;

    const artifactHandling = `

**No document write.** Keep these findings in the conversation and ledger only. Do NOT write or
edit any \`## Independent Review Evidence\` section in plan.md here; plan creation owns that section.`;

    return `## Outside Voice — Independent Challenge

Run this after the phase's complete primary work. The blind reviewer receives the full common-base
evidence and current review dimensions without conclusions. The contextual reviewer receives the
same complete common-base evidence plus labeled primary and prior-phase findings. This intentional
information difference is the review design, not a same-input experiment.

${genPlanningVoicePreflight(ctx)}

${genPlanningVoicePass(ctx, phase)}

**Present before deciding.** Only when both usable voices returned, show each full finding set and
synthesize them. Label the blind and contextual inputs, state that their context differed by design,
and surface every substantive tension from the primary pass BEFORE asking anything:

\`\`\`
CROSS-CONTEXT TENSION:
  [Topic]: Primary pass said X. Blind review said Y. Contextual review said Z. Present each
  technical claim and its evidence neutrally, then state what missing context could change the answer.
\`\`\`

Outside findings are advisory — do NOT auto-apply them, even when you agree. For every substantive
tension, use AskUserQuestion with your recommendation and reason:
- A) Accept the outside finding
- B) Keep the current approach
- C) Investigate deeper
- D) Record a TODO in TODOS.md

If the user chooses D, the option label is not the action. Immediately execute the shared TODO policy that follows this section for that exact finding, then report the returned item ID and write result. Skip or a failed command writes nothing.

Agreement across blind and contextual review is a complementary signal, not a same-input vote and
not permission to act — the user decides. If one voice is missing, report the degradation and do not
claim dual-voice consensus. If the user chooses B, keep the current approach without re-arguing.${artifactHandling}${persist}`;
}
