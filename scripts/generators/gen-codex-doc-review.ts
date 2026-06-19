/**
 * @fileoverview 文档外部声 resolver——注入到非代码路径(review Step 2-doc / plan-review 非代码)。
 * 非代码产物没有测试兜底,所以补一个独立跨模型 pass:拿产物对照 plan.md,挑差距。
 * 默认开,codex 不可用退化到 Claude 子代理,绝不阻断。只报告,不擅自改产物。
 */
export function genCodexDocReview(): string {
  return `## Outside Voice — Deliverable Review (non-code)

A non-code deliverable has no test suite to catch defects, so run an independent cross-model
pass that checks the deliverable against what plan.md asked for. Standard step, not opt-in.

**Preflight:** \`bun \${CLAUDE_PLUGIN_ROOT}/bin/codex.ts probe\` → exit 0 = Codex available;
exit != 0 = fall back to a Claude subagent. Never block.

**Construct the prompt.** Read plan.md (its goals and constraints) and the deliverable. Build:

"You are reviewing a written deliverable against the plan it was supposed to satisfy. Find:
goals in the plan that the deliverable does not actually meet, internal contradictions, claims
the deliverable makes that nothing supports, stale or placeholder content (TODO / TBD /
unfinished sections), and anything ambiguous enough that a downstream reader would build the
wrong thing. Be terse. Just the gaps.

THE PLAN AND THE DELIVERABLE:
<plan.md goals + the deliverable's content>"

**If Codex available**, pipe the prompt:
\`<prompt> | bun \${CLAUDE_PLUGIN_ROOT}/bin/codex.ts run review\`
Set the Bash \`timeout\` to 300000 (5 min). Present output verbatim under
\`CODEX SAYS (deliverable review):\`. Errors are non-blocking — note and fall back.

**If Codex unavailable (or it errored)**, dispatch a fresh-context Claude subagent (Agent
tool, 5-min cap) with the same prompt. Present under \`DELIVERABLE REVIEW (Claude subagent):\`.
Subagent fails → "Deliverable review unavailable. Continuing."

**Apply decision — informational, never auto-edit.** Zero findings → "Deliverable matches the
plan — no gaps." Otherwise present the findings, then AskUserQuestion ONCE:
- A) Apply the fixes now
- B) Skip — leave the deliverable as-is
- C) Decide per-finding

On A or per-finding approval, make the approved edits yourself (nothing is rewritten
silently). On B, the gaps stay listed in the output so they are visible. Any unresolved gap
carries into this review's verdict like any other finding.`;
}
