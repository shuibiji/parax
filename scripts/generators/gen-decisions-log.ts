/**
 * @fileoverview decisions.jsonl 写入指令 resolver——注入到所有评审 skill 模板。
 * 每个评审 skill 写完 verdict 文件后,LLM 调此命令记判决日志。
 */
export function genDecisionsLog(): string {
  return `### Persist decision

After writing the verdict file, log the result for machine reading by phase-gate:

\`bun \${CLAUDE_PLUGIN_ROOT}/bin/decisions.ts log <plan-dir> <type> <status>\`

Where:
- type = plan-review | eng-review | autoplan | review
- status = clean (PASS/PASS_WITH_CONCERNS/APPROVE) | issues_found (FAIL/BLOCKED) | skipped (not applicable)
PASS_WITH_CONCERNS maps to "clean" — the gate opens with concerns noted.

The log entry is what phase-gate reads — the .md file is for human reading only.
MUST retry once if the log command fails. If it still fails after retry, note the
failure but continue — the .md file on disk preserves the review findings for
human readers, and a missing log entry will cause phase-gate to report "not reviewed"
which is fail-safe (gate stays closed).`;
}
