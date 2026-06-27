/**
 * @fileoverview 外部声音 resolver——注入到 plan/plan-review/arch-review。
 * 主审之外找一个独立 AI 再挑一遍刺:codex 优先,不可用退化到 Claude 子代理。单声、轻量。
 * (双声并行 + consensus 对比是 autoplan 的重型形态,不在单独跑这条路。)
 */
/** @param skillName 注入目标 skill;只有评审(plan-review/arch-review)写台账,plan 不写。 */
export function genOutsideVoice(skillName: string): string {
  const isReview = skillName === "plan-review" || skillName === "arch-review";
  const persist = isReview
    ? `

**Persist.** After the challenge, log one machine record so the standalone review leaves a trail:
\`bun \${CLAUDE_PLUGIN_ROOT}/bin/tenet-journal-log.ts <plan-dir> '{"type":"outside-voice","status":"clean|issues_found","source":"codex|claude|unavailable","phase":"${skillName}","commit":"<short-sha>"}'\`
\`status\` = clean if the outside voice raised no unresolved finding, else issues_found.
(Run via /autoplan instead → autoplan runs its own dual voices and logs autoplan-voices;
this section is skipped there.)`
    : "";
  return `## Outside Voice — Independent Challenge

After the review sections are complete, run ONE independent challenge from a different
context. This is the second pair of eyes on the whole plan — not a re-run of the sections.
Never block on unavailability.

**Which voice runs (pick ONE):**
\`bun \${CLAUDE_PLUGIN_ROOT}/bin/tenet-codex-check.ts\` → exit 0 = Codex available.
- Codex available → run Codex: \`<prompt> | bun \${CLAUDE_PLUGIN_ROOT}/bin/tenet-codex-run.ts review\`
  (Bash timeout 300000). Present verbatim under \`CODEX SAYS:\`. \`source = "codex"\`.
- Codex unavailable (probe exit != 0, or it errors/times out) → fall back to ONE Claude
  subagent (Agent tool, foreground — NOT run_in_background), fresh context, same prompt.
  Present under \`OUTSIDE VOICE (Claude subagent):\`. \`source = "claude"\`.
- Both unavailable → "Outside voice unavailable. Continuing." \`source = "unavailable"\`.

The challenge prompt: find what the review missed — unstated assumptions that survived,
overcomplexity, feasibility risks taken for granted, missing dependencies, whether this is
even the right thing to build. Be direct, terse, no compliments.

**User Sovereignty.** Outside-voice findings are INFORMATIONAL until the user approves each.
For each point of tension with the review, AskUserQuestion (state your recommendation + why):
- A) Accept the outside voice (apply the change)
- B) Keep the current approach
- C) Investigate further

Cross-context agreement is a strong signal, not permission to auto-apply. The user decides.
No tension → "No tension — the outside voice agrees."${persist}`;
}
