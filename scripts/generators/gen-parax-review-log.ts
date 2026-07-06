/**
 * @fileoverview 评审记录落盘指令——注入到评审 skill 模板。
 * 评审逐发现确认后,先 Edit plan.md 正文再写 PARAX REVIEW REPORT(删旧写新),
 * 然后执行本指令写一条机器记录。reviews.jsonl 是下游门禁的真相源;
 * PARAX REVIEW REPORT 是人读仪表盘,不参与机器判定。
 */
export function genParaxReviewLog(): string {
  return `### Ledger write

After writing PARAX REVIEW REPORT, append one machine record to
{branch}-reviews.jsonl (downstream gates read this, not the REPORT):

\`\`\`bash
echo '<json>' | bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-review-log.ts write <slug>
\`\`\`

parax-review-log write validates the JSON before appending — malformed JSON is
rejected instead of silently written as a bad line.

JSON fields:
- \`type\` = plan-review | plan-arch-review | review | outside-voice | autoplan-voices | adversarial-review | codex-review
  - codex-review is the one type whose \`findings\`/\`findings_fixed\` are NUMBERS
    (marker counts), not the finding-object array below — consumers iterating
    \`findings\` arrays must skip codex-review records.
  - autoplan does not write its own record; each sub-review it dispatches writes
    its own, tagged with \`via:"autoplan"\`. \`autoplan-voices\` records dual-voice
    consensus metadata (one per review phase).
- \`status\` = clean (no blocking findings) | issues_found (blocking findings remain)
- \`ts\` — ISO-8601 timestamp of the review (downstream gates use this for recency).
- \`plan\` (review records) — \`"<plan-file basename>"\` (pipeline review tied to a
  specific plan) | \`"none"\` (standalone review — no plan existed; records audit trail
  but does NOT represent requirement closure). Absent → legacy: if the branch has
  exactly ONE plan, treat as that plan's record with a warn for all record types
  (plan-review/plan-arch-review/review — legacy closure records must not become invisible);
  otherwise (0 or 2+ plans) → the record's closure verdict is unverifiable —
  warn and do NOT count it toward any plan's completion.
- Required fields (phase gate + staleness detection):
  - \`commit\` — current HEAD short sha (\`git rev-parse --short HEAD\`).
  - \`via\` — \`"standalone"\` (invoked directly) | \`"autoplan"\` (dispatched by autoplan).
- Staleness detection: downstream compares the record's \`commit\` against current
  HEAD (\`git rev-list --count <stored-commit>..HEAD\`). Records with no \`commit\`
  field are treated as legacy — warn but do not block.
- \`plan_sha\` (plan-review / plan-arch-review records) — first 16 hex chars of
  \`shasum -a 256 <plan-file>\`, computed AFTER all plan edits of that review.
  The plan file lives outside git, so \`commit\` alone cannot detect a plan edited
  after its review — downstream recomputes the shasum and compares: mismatch →
  the plan changed since the review → treat the review as stale (re-run it).
  \`via:"autoplan"\` runs write the SAME final hash on both phase records — the
  plan state autoplan hands downstream is the staleness anchor, not per-phase
  intermediates. Records without \`plan_sha\` are legacy — warn but do not block.
- Optional (mirror PARAX REVIEW REPORT so jsonl is the complete machine ledger):
  - \`issues_found\` (number), \`critical_gaps\` (number), \`unresolved\` (number)
  - \`findings\` (array, for cross-review dedup):
    - \`fingerprint\` = code findings: \`path:line:category\`; plan-level: \`plan.md:<section>:<dimension>\`
    - \`severity\` = CRITICAL | INFORMATIONAL (required for all findings)
    - \`action\` = skipped | fixed | auto-fixed
    - \`file\` = repo-relative path or plan.md section name
    - \`confidence\` = 1-10 integer (8-10 confirmed, 5-7 likely, 3-4 uncertain, 1-2 noise)
  - \`risk_accepted\` (object; only when user knowingly accepts a risk without fixing):
    \`{by, reason, mitigations}\`. \`status\` stays \`issues_found\` (the finding is real);
    this block records a gated acceptance so downstream sees controlled risk.
  - review-specific fields (consumed by dashboard + cross-review dedup):
    - \`critical\` (number), \`informational\` (number), \`quality_score\` (number, 1-10)
    - \`checklists\` (object: \`name -> {dispatched:bool, findings?:number, critical?:number, informational?:number, reason?:string}\` — per-checklist stats for adaptive gating; \`reason\` ("scope"|"gated"|"small-diff"|"forced-off"|"error") records why a skipped checklist did not run).
    - \`source\` (string — which voices produced the record; per type:
      adversarial-review "both" | "claude"; outside-voice "codex" | "claude" | "unavailable";
      autoplan-voices "codex+subagent" | "codex-only" | "subagent-only" | "unavailable")
    - \`phase\` (string — outside-voice / autoplan-voices: which review phase the
      voices ran for, "plan-review" | "plan-arch-review")
    - \`consensus_confirmed\` / \`consensus_disagree\` (numbers — autoplan-voices:
      cross-voice agreement counts)
    - \`gate\` (string — adversarial-review: "pass" | "fail" | "skipped" | "informational";
      codex-review: "pass" | "fail" (review mode) | "advisory" (challenge/consult))

Examples:

\`\`\`bash
echo '{"type":"plan-review","plan":"<basename>","ts":"2026-06-28T14:30:00Z","status":"clean","issues_found":0,"via":"standalone","commit":"a1b2c3d","plan_sha":"9f86d081884c7d65"}' | bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-review-log.ts write <slug>
echo '{"type":"plan-arch-review","plan":"<basename>","ts":"2026-06-28T15:00:00Z","status":"clean","issues_found":3,"critical_gaps":0,"via":"autoplan","commit":"a1b2c3d","plan_sha":"9f86d081884c7d65"}' | bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-review-log.ts write <slug>
echo '{"type":"review","plan":"<basename-or-none>","ts":"2026-06-28T16:00:00Z","status":"issues_found","issues_found":1,"via":"standalone","commit":"a1b2c3d","quality_score":7.5,"checklists":{"testing":{"dispatched":true,"findings":2,"critical":0,"informational":2},"security":{"dispatched":false,"reason":"scope"}},"findings":[{"fingerprint":"src/app.ts:42:correctness","action":"skipped","file":"src/app.ts","confidence":8}]}' | bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-review-log.ts write <slug>
echo '{"type":"adversarial-review","ts":"2026-06-28T16:05:00Z","status":"clean","source":"both","gate":"pass","commit":"a1b2c3d"}' | bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-review-log.ts write <slug>
\`\`\`

\`status\` is determined directly from findings: blocking findings remain -> issues_found,
all clear -> clean. The "VERDICT:" line in PARAX REVIEW REPORT is human-read text;
jsonl's \`status\` is the machine criterion.

Write fails -> retry once. Still fails -> stop and tell user the ledger was not
written. Downstream skills read the ledger record (not the REPORT) to decide
whether a review has run; an unlogged review equals an un-run review, regardless
of what the REPORT says.`;
}
