/**
 * @fileoverview 双声检查 resolver——注入到 plan/plan-review/eng-review。
 * 两个独立 AI 系统各自独立评审,同 prompt、同权重,发现对比建 consensus。
 * 默认开,codex 不可用就退化到 Claude 子代理,绝不阻断。
 */
export function genOutsideVoice(): string {
  return `## Outside Voice — Independent Second Review

After the review sections are complete, run a second independent review from a different
AI system. This is NOT a "second opinion" — both voices have equal weight. Two independent
models agreeing is a stronger signal than one.

**Preflight:** \`bun \${CLAUDE_PLUGIN_ROOT}/bin/codex.ts probe\` → exit 0 = Codex available;
exit != 0 = fall back to a Claude subagent. Never block on unavailability.

**First voice (Claude subagent):** Agent tool, foreground — do NOT use run_in_background.
Same prompt, same review scope. Subagent fails → "Claude subagent unavailable. Continuing."

**Second voice (Codex, if available):**
\`<prompt> | bun \${CLAUDE_PLUGIN_ROOT}/bin/codex.ts run review\`
Bash timeout 300000 (5 min). Present output verbatim under \`CODEX SAYS:\`.
Codex unavailable → degrade to Claude subagent with fresh context.

**Both voices must complete before consensus.** After both return, build the consensus table:

\`\`\`
DUAL VOICES — CONSENSUS TABLE:
═══════════════════════════════════════════════════════════════
  Dimension                    Claude  Codex  Consensus
  ──────────────────────────── ─────── ─────── ─────────
  1. <dimension>               <tick>  <tick>  CONFIRMED / DISAGREE
  ...
═══════════════════════════════════════════════════════════════
\`\`\`

**Degradation matrix.** Only one voice ran → tag it:
- Both ran → \`source: "codex+subagent"\`
- Codex only → \`source: "codex-only"\`
- Subagent only → \`source: "subagent-only"\`
- Neither → \`source: "unavailable"\`

**User Sovereignty.** For each DISAGREE, AskUserQuestion (RECOMMENDATION + completeness scores):
- A) Accept the outside voice
- B) Keep the current approach
- C) Investigate further

Cross-model agreement is a strong signal, not permission to auto-apply.`;
}
