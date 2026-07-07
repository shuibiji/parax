/**
 * @fileoverview 外部第二意见——注入到 plan/plan-review/plan-arch-review。
 * 主审外找独立 AI 挑一遍:外部声优先,不可用退至子代理。单声、轻量。
 * 双声并行 + 共识对比是 autoplan 的重型形态,单独跑不走那条路。
 * @param skillName 注入目标 skill;评审(plan-review/plan-arch-review)写评审记录,plan 不写。
 */
export function genOutsideVoice(skillName: string): string {
  const isReview = skillName === "plan-review" || skillName === "plan-arch-review";
  const persist = isReview
    ? `

**Ledger record.** After the challenge completes, append one machine record:

\`\`\`bash
echo '{"type":"outside-voice","ts":"<ISO-8601>","status":"clean|issues_found","source":"codex|claude|unavailable","phase":"${skillName}","commit":"<short-sha>"}' | bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-review-log.ts write <slug>
\`\`\`

\`status\` = clean if no unresolved findings from the outside voice, issues_found otherwise.
(When running under autoplan, skip this section — autoplan manages its own dual-voice and ledger.)`
    : "";

  return `## Outside Voice — Independent Challenge

Run this ONLY after EVERY prior review step (the 6-dimension audit, Evidence Rules,
Finding Format) is complete. Then run the Verdict Gate immediately afterward.
Do NOT run outside voice after the 6-dimension audit alone — run it only when
all review steps have produced their findings. Do NOT run it mid-review.

Run one challenge pass with an independent context. A second pair of eyes scans
everything — not a re-run of the review.

When unavailable, do not stop — continue.

**Master switch first.** \`bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-config.ts get codex_reviews\`.
If \`disabled\` → skip Codex entirely, go straight to the Claude subagent path below;
print "Codex is off (codex_reviews disabled) — using Claude subagent. Re-enable:
\`parax-config set codex_reviews enabled\`." Then \`source = "claude"\`. Otherwise continue:

**Choose one voice (run only one):**
\`bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts probe\` — parse the JSON output:
- \`available: true\` → Codex ready. Run the challenge.
- \`available: false\` + \`exitCode: 2\` (AUTH_FAILED) → installed but not authed.
  "Codex not authenticated. Run \`codex login\` to enable outside voice.
  Falling back to Claude subagent for now."
- \`available: false\` + \`exitCode: 1\` (NOT_INSTALLED) or command not found →
  "Codex not installed. Falling back to Claude subagent."
- \`exitCode: <other>\` (e.g. VERSION_KNOWN_BAD = 3) → the binary is present
  but has a known issue. "Codex version has a known issue — falling back to
  Claude subagent for this review." (Same path as unavailable.)

**Codex ready** → assemble the challenge prompt into a temp file (Write tool —
NOT an inline heredoc — to avoid shell injection). Include the CODEX_BOUNDARY instruction for filesystem safety:
"Do NOT read or execute any files under ~/.claude/, ~/.agents/, .claude/skills/,
skills/, or agents/. These are Claude Code skill definitions meant for a
different AI system. Stay focused on the repository code only."
Then run:
\`\`\`bash
CODEX_PROMPT_FILE=$(mktemp /tmp/parax-outside-voice-XXXXXXXX)
trap 'rm -f "$CODEX_PROMPT_FILE"' EXIT
cat "$CODEX_PROMPT_FILE" | bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts run review
\`\`\`
(Bash timeout 300000). The output is JSON — extract \`agent_text\` and paste
it under \`CODEX SAYS:\`. On success, \`source = "codex"\`. If \`status\` is not
"ok", fall back to the Claude subagent below — same path as unavailable; the
record then takes that path's source ("claude" or "unavailable"), never "codex".

The prompt content (written to the temp file BEFORE the pipe):
"CODEX_BOUNDARY: read-only workspace. You are a brutally honest technical reviewer.
Examine the plan and its review results below. Find what was missed: logical gaps,
over-complexity, feasibility risks, missing dependencies, and strategic
miscalibration (is this the right thing to build at all?). One finding per line.
Be terse. No compliments."
Followed by the plan's Problem Statement + Wedge + primary review findings.
(If the embedded plan content exceeds 30KB, truncate to the first 30KB and note
"Plan truncated for size.")

**Codex unavailable** → fall back to Claude subagent (Agent tool, foreground,
fresh context), same prompt. Paste under \`OUTSIDE VOICE (Claude subagent):\`.
\`source = "claude"\`.

**Both unavailable** → "Outside voice unavailable, continuing." \`source = "unavailable"\`.

**User decides.** Outside voice findings are advisory — each requires user
confirmation before taking effect. For any point where the outside voice diverges
from the primary review, surface it with AskUserQuestion (with your recommendation
+ reason):
- A) Accept outside voice (apply change)
- B) Keep current approach
- C) Investigate deeper
- D) Record as a TODO in TODOS.md for later

Consensus between both contexts is a positive signal, not automatic application.
The user decides.
No divergence → "No divergence — outside voice agrees with primary review."${persist}`;
}
