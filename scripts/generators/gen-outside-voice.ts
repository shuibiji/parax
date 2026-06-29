/**
 * @fileoverview 外部第二意见——注入到 plan/plan-review/arch-review。
 * 主审外找独立 AI 挑一遍:外部声优先,不可用退至子代理。单声、轻量。
 * 双声并行 + 共识对比是 autoplan 的重型形态,单独跑不走那条路。
 * @param skillName 注入目标 skill;评审(plan-review/arch-review)写台账,plan 不写。
 */
export function genOutsideVoice(skillName: string): string {
  const isReview = skillName === "plan-review" || skillName === "arch-review";
  const persist = isReview
    ? `

**Ledger record.** After the challenge completes, append one machine record:
echo '{"type":"outside-voice","ts":"<ISO-8601>","status":"clean|issues_found","source":"codex|claude|unavailable","phase":"${skillName}","commit":"<short-sha>"}' | bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-review-log.ts write <slug>
\`status\` = clean if no unresolved findings from the outside voice, issues_found otherwise.
(When running under autoplan, skip this section — autoplan manages its own dual-voice and ledger.)`
    : "";

  return `## Outside Voice — Independent Challenge

After the review section completes, run one challenge pass with an independent
context. A second pair of eyes scans everything — not a re-run of the review.

When unavailable, do not stop — continue.

**Choose one voice (run only one):**
\`bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts probe\` → exit 0 = Codex available.

- **Codex available** → assemble the challenge prompt, write it to a temp file
  (prevents shell injection from user-derived content), then run:
  \`\`\`bash
  CODEX_PROMPT_FILE=$(mktemp /tmp/parax-outside-voice-XXXXXXXX)
  trap 'rm -f "$CODEX_PROMPT_FILE"' EXIT
  cat > "$CODEX_PROMPT_FILE" <<'CEOF'
  You are a brutally honest technical reviewer examining a plan and its review
  results. The review has already run through multiple dimensions — your job is
  NOT to repeat that. Find what it missed: logical gaps and unstated assumptions
  that survived scrutiny, over-complexity (is there a simpler approach the
  review was too deep to see?), feasibility risks taken for granted, missing
  dependencies or sequencing issues, and whether this should be done at all.
  Be direct. Be terse. No compliments. Just the problems.
  CEOF
  # Append the plan summary + primary review findings (the substance being challenged):
  cat >> "$CODEX_PROMPT_FILE" <<'CEOF2'
  <paste plan summary (Problem Statement + Wedge + key findings) and primary review results here>
  CEOF2
  cat "$CODEX_PROMPT_FILE" | bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts run review
  \`\`\`
  (Bash timeout 300000). The output is JSON — extract \`agent_text\` and paste
  it under \`CODEX SAYS:\`. If \`status\` is not "ok", treat as unavailable.
  \`source = "codex"\`.

- **Codex unavailable** (probe exit != 0 / error / timeout) → fall back to a Claude
  subagent (Agent tool, foreground, fresh context), same prompt.
  Paste results under \`OUTSIDE VOICE (Claude subagent):\`. \`source = "claude"\`.

- **Both unavailable** → "Outside voice unavailable, continuing." \`source = "unavailable"\`.

**User decides.** Outside voice findings are advisory — each requires user
confirmation before taking effect. For any point where the outside voice diverges
from the primary review, surface it with AskUserQuestion (with your recommendation
+ reason):
- A) Accept outside voice (apply change)
- B) Keep current approach
- C) Investigate deeper

Consensus between both contexts is a positive signal, not automatic application.
The user decides.
No divergence → "No divergence — outside voice agrees with primary review."${persist}`;
}
