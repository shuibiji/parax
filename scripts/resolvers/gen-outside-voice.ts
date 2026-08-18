/**
 * @fileoverview 规划阶段完成主审后的独立复核段。
 *
 * Claude 宿主固定先运行 fresh Claude subagent，再按 Codex 可用性运行第二个声音；
 * 两边读取同一题面。Codex 宿主明确执行 single-host review，不把本地 Codex 冒充
 * 外部模型。plan 会把可用的外部意见带入计划；独立 review 只写审计记录。
 */
import type {BuildContext} from "./index.ts";
import {
    genPlanningVoicePass,
    genPlanningVoicePreflight,
    type PlanningVoicePhase,
} from "./planning-voice-protocol.ts";

const PHASES: Partial<Record<string, PlanningVoicePhase>> = {
    plan: "plan-draft",
    "plan-review": "plan-review",
    "plan-eng-review": "plan-eng-review",
};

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

    const artifactHandling = isReview
        ? `

**No document write.** Keep these findings in the conversation and ledger only. Do NOT write or
edit any \`## Cross-Model Perspective\` section in plan.md here; plan creation owns that section.`
        : isCodex
            ? `

**No false cross-model section.** The single-host result stays in the conversation with
\`[external-claude-unavailable]\` and \`Cross-model: N/A\`. Do not create a
\`## Cross-Model Perspective\` section without an actual external voice.`
            : `

**Carry a usable perspective into the plan.** plan.md is not written yet at this step. Do NOT try
to Edit a file that does not exist. Hold the independent cold read in the draft and, when at least
one outside voice returned usable findings, include a \`## Cross-Model Perspective\` section when
Step 6.2 writes plan.md. Capture its steelman, key insight, challenged premise, and which tensions
the user accepted or kept. If \`source: unavailable\`, do not write an empty section.`;

    return `## Outside Voice — Independent Challenge

Run this after the phase's complete primary work. The independent reader receives the full phase
evidence but none of the primary findings, so agreement or disagreement is not primed.

${genPlanningVoicePreflight(ctx)}

${genPlanningVoicePass(ctx, phase)}

**Present before deciding.** Show each usable voice's full findings. Then surface every substantive
difference from the primary pass BEFORE asking anything:

\`\`\`
CROSS-MODEL TENSION:
  [Topic]: Primary pass said X. Outside evidence says Y. Present both perspectives neutrally and
  state what missing context could change the answer.
\`\`\`

Outside findings are advisory — do NOT auto-apply them, even when you agree. For every substantive
tension, use AskUserQuestion with your recommendation and reason:
- A) Accept the outside finding
- B) Keep the current approach
- C) Investigate deeper
- D) Record a TODO in TODOS.md

Cross-model agreement is a strong signal, not permission to act — the user decides. If the user
chooses B, keep the current approach without re-arguing.${artifactHandling}${persist}`;
}
