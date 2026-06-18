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
- status = clean (PASS/APPROVE) | issues_found (FAIL/BLOCKED) | skipped (not applicable)

The log entry is what phase-gate reads — the .md file is for human reading only.
If the log command fails (e.g. directory missing), note it and continue — the log is
supplementary; the review file on disk is the authoritative record.`;
}
