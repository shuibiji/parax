/**
 * @fileoverview journal.jsonl 写入指令 resolver——注入到所有评审 skill 模板。
 * 评审通过 AskUserQuestion 逐发现确认后,Edit plan.md 正文 + 写 ## REVIEW REPORT 段(删旧写新)。
 * 然后调此命令落一条机器记录(journal.jsonl 是机器台账,REVIEW REPORT 是人读仪表盘)。
 * plan-review / arch-review 不再产出独立 verdict 文件。
 */
export function genJournalLog(): string {
  return `### Persist decision

After the REVIEW REPORT is written to plan.md, log the machine record (the journal.jsonl
counterpart; downstream gates read this, not the human-readable REPORT):

\`bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-journal-log.ts <plan-dir> '<json>'\`

The JSON record:
- \`type\` = plan-review | arch-review | review
  - \`autoplan\` is NOT a log type. /autoplan writes child review records with \`via:"autoplan"\`.
- \`status\` = clean (no blocking findings) | issues_found (blocking findings remain)
- **Always include these fields** (used by phase-gate and staleness detection):
  - \`commit\` — current HEAD short sha (\`git rev-parse --short HEAD\`). Phase-gate compares
    this against plan.md's current HEAD to detect stale reviews.
  - \`via\` — \`"standalone"\` when run standalone; \`"autoplan"\` when dispatched by /autoplan.
    Downstream gates use this to show the review source.
- **arch-review MUST also include \`substance_hash\`** — the plan's substance fingerprint at review time:
  \`substance_hash=$(bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-plan-hash.ts <plan-dir>/plan.md)\`. /implement
  re-hashes the plan at build time and compares; a mismatch means the plan was edited after this
  arch-review (stale review → implement BLOCKs). Omitting it disables stale-plan detection. Compute
  it AFTER all plan.md edits for this review are written (so it fingerprints the reviewed state).
- Optional, mirroring the REVIEW REPORT so the jsonl is a full machine counterpart:
  - \`issues_found\` (number), \`critical_gaps\` (number), \`unresolved\` (number)
  - \`findings\` (array of per-finding action records for cross-review dedup):
    - \`fingerprint\` = stable \`path:line:category\` (code findings) or \`plan.md:<section>:<dimension>\` (plan-level findings)
    - \`action\` = skipped | fixed | auto-fixed
    - \`file\` = repo-relative file path or plan.md section name
  - \`risk_accepted\` (object; present only when the user knowingly accepted a specific technical
    finding instead of fixing it): \`{by, reason, mitigations}\`. The \`status\` stays
    \`issues_found\` (the finding is real and unresolved); this block records that it proceeds
    under protest, so downstream sees an accepted risk, not a clean pass.
  - Review-specific (for \`type:"review"\` only; dashboard and cross-review-dedup consume these):
    - \`critical\` (number), \`informational\` (number), \`quality_score\` (number)
    - \`checklists\` (object of \`name → {dispatched:bool, findings?:number, critical?:number, informational?:number}\`)

Examples:
\`bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-journal-log.ts <plan-dir> '{"type":"plan-review","status":"clean","issues_found":0,"via":"standalone","commit":"a1b2c3d"}'\`
\`bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-journal-log.ts <plan-dir> '{"type":"arch-review","status":"clean","issues_found":3,"critical_gaps":0,"via":"autoplan","commit":"a1b2c3d","substance_hash":"6dae5c1843b8224f"}'\`
\`bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-journal-log.ts <plan-dir> '{"type":"review","status":"issues_found","issues_found":1,"via":"standalone","commit":"a1b2c3d","findings":[{"fingerprint":"src/app.ts:42:correctness","action":"skipped","file":"src/app.ts"}]}'\`

Decide \`status\` directly from the findings — there is NO PASS/FAIL verdict enum to map. The
REVIEW REPORT's human "VERDICT:" line is prose for readers; this jsonl \`status\` is the machine truth.

MUST retry once if the log command fails. Still failing after retry → STOP and tell the user the
verdict is NOT recorded. Downstream skills read this ledger record (not the REVIEW REPORT) to decide
whether the review ran — an unlogged verdict means scenarios/implement would proceed as if this
review never happened. The REPORT alone does not close it; surface the failure loudly.`;
}
