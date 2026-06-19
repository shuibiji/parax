/**
 * @fileoverview decisions.jsonl 写入指令 resolver——注入到所有评审 skill 模板。
 * 评审写完 verdict 文件后,LLM 调此命令落一条机器记录(md 的机器镜像,phase-gate 读它)。
 */
export function genDecisionsLog(): string {
  return `### Persist decision

After writing the verdict file, log the machine record (this is what phase-gate reads — the
.md is for humans):

\`bun \${CLAUDE_PLUGIN_ROOT}/bin/decisions.ts log <plan-dir> '<json>'\`

The JSON record:
- \`type\` = plan-review | eng-review | review
  - \`autoplan\` is NOT a log type. /autoplan writes child review records with \`via:"autoplan"\`.
- \`status\` = clean (no blocking findings) | issues_found (blocking findings remain) | skipped (not applicable)
- Optional, mirroring the md report so the jsonl is a real machine counterpart of it:
  - \`issues_found\` (number), \`critical_gaps\` (number), \`unresolved\` (number)
  - \`commit\` (current HEAD short sha — \`git rev-parse --short HEAD\`, for staleness detection)
  - \`via\` (who ran it — e.g. "autoplan" when dispatched; omit when run standalone)
  - \`findings\` (array of per-finding action records for cross-review dedup):
    - \`fingerprint\` = stable \`path:line:category\`
    - \`action\` = skipped | fixed | auto-fixed
    - \`file\` = repo-relative file path
  - Review-specific (for \`type:"review"\` only; dashboard and cross-review-dedup consume these):
    - \`critical\` (number), \`informational\` (number), \`quality_score\` (number)
    - \`specialists\` (object of \`name → {dispatched:bool, findings?:number, critical?:number, informational?:number}\`)

Examples:
\`bun \${CLAUDE_PLUGIN_ROOT}/bin/decisions.ts log <plan-dir> '{"type":"review","status":"clean","issues_found":0,"critical_gaps":0,"commit":"a1b2c3d"}'\`
\`bun \${CLAUDE_PLUGIN_ROOT}/bin/decisions.ts log <plan-dir> '{"type":"plan-review","status":"clean","issues_found":0,"via":"autoplan","commit":"a1b2c3d"}'\`
\`bun \${CLAUDE_PLUGIN_ROOT}/bin/decisions.ts log <plan-dir> '{"type":"review","status":"issues_found","issues_found":1,"commit":"a1b2c3d","findings":[{"fingerprint":"src/app.ts:42:correctness","action":"skipped","file":"src/app.ts"}]}'\`
\`bun \${CLAUDE_PLUGIN_ROOT}/bin/decisions.ts log <plan-dir> '{"type":"review","status":"clean","issues_found":0,"critical":0,"informational":0,"quality_score":9,"specialists":{"testing":{"dispatched":true,"findings":0}},"commit":"a1b2c3d"}'\`

Only \`skipped\` findings are used to suppress future repeats. \`fixed\` and \`auto-fixed\` are
logged for auditability but MUST be re-checkable in later reviews.

Decide \`status\` directly from the findings — there is NO PASS/FAIL verdict enum to map. The
md's human "VERDICT:" line is prose for readers; this jsonl \`status\` is the machine truth.

MUST retry once if the log command fails. Still failing after retry → note it and continue:
the .md preserves the findings for humans, and a missing log entry makes phase-gate report
"not reviewed" (fail-safe — the gate stays closed).`;
}
