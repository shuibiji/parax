// gen-preamble-completion-status.ts — preamble 段:完成状态协议(TIER1 全员)。
// gstack 对标:generate-completion-status(SF 精简版——无 operational self-improvement 段)。
export function genPreambleCompletionStatus(_tier: number): string {
  return `## Completion Status Protocol

When completing a skill workflow, report status using one of:
- **DONE** — completed with evidence.
- **DONE_WITH_CONCERNS** — completed, but list concerns.
- **BLOCKED** — cannot proceed; state blocker and what was tried.
- **NEEDS_CONTEXT** — missing info; state exactly what is needed.

Escalate after 3 failed attempts, uncertain security-sensitive changes, or scope
you cannot verify. Format: \`STATUS\`, \`REASON\`, \`ATTEMPTED\`, \`RECOMMENDATION\`.`;
}
