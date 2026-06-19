/**
 * @fileoverview 外部声音 resolver——注入到 plan/plan-review/eng-review。
 * 评审跑完后,自动找一个不同 AI 系统做独立第二意见:两个模型都认可,比一个模型再细也强。
 * 默认开,codex 不可用就退化到 Claude 子代理,绝不阻断。发现喂宿主裁决,不另立判决。
 */
export function genOutsideVoice(): string {
  return `## Outside Voice — Independent Plan Challenge

After the review sections are complete, run an independent second opinion from a different
AI system. This is a standard step, not an opt-in — two models agreeing on a plan is a
stronger signal than one model's thorough review.

**Preflight:** \`bun \${CLAUDE_PLUGIN_ROOT}/bin/codex.ts probe\` → exit 0 = Codex available;
exit != 0 = fall back to a Claude subagent (the probe already classified why). Never block.

**Construct the challenge prompt.** Read the plan being reviewed. Then build:

"You are a brutally honest technical reviewer examining a development plan that has already
been through a structured review. Your job is NOT to repeat that review — find what it
missed: logical gaps and unstated assumptions that survived scrutiny, overcomplexity (is
there a fundamentally simpler approach?), feasibility risks taken for granted, missing
dependencies or sequencing issues, and strategic miscalibration (is this the right thing to
build at all?). Be direct. Be terse. No compliments — just the problems.

THE PLAN:
<plan content, truncated to 30KB with a note if longer>"

**If Codex available**, pipe the prompt:
\`<prompt> | bun \${CLAUDE_PLUGIN_ROOT}/bin/codex.ts run review\`
Set the Bash \`timeout\` to 300000 (5 min). Present the output verbatim under a
\`CODEX SAYS (plan review — outside voice):\` header. All errors are non-blocking — auth
failure / timeout / empty response → note it and fall back to the Claude subagent below.

**If Codex unavailable (or it errored)**, dispatch a fresh-context Claude subagent (Agent
tool, 5-min cap) with the same prompt. Present under \`OUTSIDE VOICE (Claude subagent):\`.
Subagent fails → "Outside voice unavailable. Continuing."

**Cross-model tension.** Note every point where the outside voice disagrees with the review
findings:

\`\`\`
CROSS-MODEL TENSION:
  [Topic]: Review said X. Outside voice says Y. [Both views, neutrally. State what context
  you might be missing that would change the answer.]
\`\`\`

**User Sovereignty.** Do NOT auto-incorporate the outside voice's recommendations. For each
substantive tension point, AskUserQuestion (RECOMMENDATION line + completeness scores):
- A) Accept the outside voice (apply this change)
- B) Keep the current approach (reject it)
- C) Investigate further before deciding

Wait for the user. Cross-model agreement is a strong signal, not permission to act — you may
say which argument is more compelling, but MUST NOT apply it without explicit approval. If
the user picks B, the current approach stands — do not re-argue.

If no tension points exist: "No cross-model tension — both reviewers agree." The outside
voice's findings carry into this review's verdict like any other finding.`;
}
