/**
 * @fileoverview 台账落盘指令——注入到 plan-review / plan-eng-review,按宿主生成
 * 各自的一条写入命令(只含该评审自己写的字段)。
 *
 * 顺序:评审逐发现确认、改完 plan.md 正文之后,先执行本指令把机器记录追加进
 * {branch}-reviews.jsonl;随后的 Review Status 仪表盘和 PARAX REVIEW REPORT
 * 都从这份台账读出。reviews.jsonl 是下游门禁的真相源;REPORT 是人读仪表盘,
 * 不参与机器判定。
 *
 * 其余写台账的 skill(review / codex / autoplan / 外声 / 对抗步)在各自手册里
 * 自带写入块,不经过本文件。
 */
export function genParaxReviewLog(skillName: string): string {
    const eng = skillName === "plan-eng-review";
    const counts = eng
        ? `"unresolved":N,"critical_gaps":N,"issues_found":N`
        : `"unresolved":N,"issues_found":N`;
    const statusRule = eng
        ? `- \`status\` — "clean" if 0 unresolved decisions AND 0 critical gaps; otherwise "issues_found".`
        : `- \`status\` — "clean" if 0 unresolved decisions AND no blocking findings remain; otherwise "issues_found".`;
    const countLegend = eng
        ? `- \`unresolved\` — count of open decisions the user has not resolved.
- \`critical_gaps\` — count of critical gaps flagged in the Failure Modes dimension.
- \`issues_found\` — total findings this round, including fixed ones.`
        : `- \`unresolved\` — count of open decisions the user has not resolved.
- \`issues_found\` — total findings this round, including fixed ones.`;
    return `### Ledger write

**PLAN MODE EXCEPTION — ALWAYS RUN:** This command writes review metadata to
\`~/.parax/\` (user config directory, not project files) — the same pattern as
the preamble's own \`~/.parax/\` writes. The Review Status dashboard and every
downstream ledger gate depend on this data; skipping this write breaks them.

Persist the review record (do this before the dashboard and report steps below).
Append one machine record to {branch}-reviews.jsonl (downstream gates read this,
not the REPORT):

\`\`\`bash
echo '{"type":"${skillName}","plan":"<basename>","ts":"<ISO-8601>","status":"<clean|issues_found>",${counts},"commit":"<short-sha>","findings":[{"fingerprint":"plan.md:<section>:<dimension>","severity":"<CRITICAL|INFORMATIONAL>","action":"<fixed|auto-fixed|skipped>","file":"plan.md <section>","confidence":N}]}' | bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-review-log.ts write <slug>
\`\`\`

Substitute every placeholder from this run's actual findings:
- \`plan\` — the plan-file basename this review ran against (a plan review always
  has one; downstream scopes records to their plan by this field).
- \`ts\` — current ISO-8601 datetime.
${statusRule}
${countLegend}
- \`commit\` — output of \`git rev-parse --short HEAD\` (downstream compares it
  against the then-current HEAD to detect stale reviews).
- \`findings\` — one entry per finding; \`[]\` when the review found nothing.
  \`fingerprint\` \`plan.md:<section>:<dimension>\` feeds cross-review dedup: a later
  review skips re-asking about a fingerprint the user already ruled on.
  \`confidence\` = 1-10 integer (8-10 confirmed, 5-7 likely, 3-4 uncertain, 1-2 noise).
- \`via\` — omit it: a run through this instruction is a standalone run, and absence
  of \`via\` means standalone. Reviews dispatched by autoplan are logged by autoplan's
  own block, which tags them \`"via":"autoplan"\`; the dashboard shows the tag when present.
- \`risk_accepted\` (optional; only when the user knowingly accepts a risk without
  fixing): \`{by, reason, mitigations}\`. \`status\` stays \`issues_found\` (the finding
  is real); this block records a gated acceptance so downstream sees controlled risk.

parax-review-log write validates the JSON before appending — malformed JSON is
rejected instead of silently written as a bad line. That check is syntax-only:
filling the fields above correctly is this instruction's job; nothing re-checks them.

Write fails -> retry once. Still fails -> stop and tell user the ledger was not
written. Downstream skills read the ledger record (not the REPORT) to decide
whether a review has run; an unlogged review equals an un-run review, regardless
of what the REPORT says.`;
}
