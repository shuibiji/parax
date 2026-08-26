/**
 * @fileoverview 构建规划阶段主审后的独立复核流程
 */

import type {BuildContext} from "./index.ts";
import {
    genPlanningVoicePass,
    genPlanningVoicePreflight,
    type PlanningVoicePhase,
} from "./gen-planning-voice-protocol.ts";

// 支持独立复核的 Skill 与规划阶段映射
const PHASES: Partial<Record<string, PlanningVoicePhase>> = {
    plan: "plan-draft",
    "plan-review": "plan-review",
    "plan-eng-review": "plan-eng-review",
};

/**
 * 生成规划主审完成后的独立复核规则
 *
 * 由 plan plan-review 和 plan-eng-review Skills 在各自主审完成后消费
 * @param ctx 构建上下文
 * @returns 当前规划阶段和宿主的独立复核规则
 */
export function genOutsideVoice(ctx: BuildContext): string {
    const phase = PHASES[ctx.skillName];
    if (!phase) {
        throw new Error(`OUTSIDE_VOICE is not defined for skill "${ctx.skillName}"`);
    }

    const isReview = phase === "plan-review" || phase === "plan-eng-review";
    const isCodex = (ctx.hostName ?? "claude") === "codex";
    const persist = isReview
        ? `

**Ledger record.** After the pass completes, append one machine record. Substitute the actual
source and consensus counts; a single usable voice or a Codex-host run uses zero for both counts.

\`\`\`bash
echo '{"type":"outside-voice","ts":"'"$(date -u +%Y-%m-%dT%H:%M:%SZ)"'","status":"clean|issues_found","source":"codex+subagent|codex-only|subagent-only|unavailable","phase":"${ctx.skillName}","consensus_confirmed":N,"consensus_disagree":N,"commit":"'"$(git rev-parse --short HEAD)"'"}' | bun \${PARAX_ROOT}/bin/parax-review-log.ts write
\`\`\`

\`status\` is \`clean\` only when no unresolved finding remains. When running under autoplan,
skip this record because autoplan owns its phase records.`
        : "";

    let artifactHandling: string;
    if (isReview) {
        artifactHandling = `

**No document write.** Keep these findings in the conversation and ledger only. Do NOT write or
edit any \`## Independent Review Evidence\` section in plan.md here; plan creation owns that section.`;
    } else if (isCodex) {
        artifactHandling = `

**No false evidence section.** The single-host result stays in the conversation with
\`[external-claude-unavailable]\` and \`Cross-model: N/A\`. Do not create an
\`## Independent Review Evidence\` section without an actual external voice.`;
    } else {
        artifactHandling = `

**Carry usable outside evidence into the plan.** plan.md is not written yet at this step. Do NOT try
to Edit a file that does not exist. Hold the independent cold read in the draft and, when at least
one outside voice returned usable findings, include an \`## Independent Review Evidence\` section when
Step 6.2 writes plan.md. Capture its steelman, key insight, challenged premise, and which tensions
the user accepted or kept. If \`source: unavailable\`, do not write an empty section.`;
    }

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
