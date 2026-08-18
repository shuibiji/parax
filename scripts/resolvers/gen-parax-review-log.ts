/**
 * @fileoverview 让评审把自己这一轮的结果记一笔到台账里。
 *
 * 台账是 {branch}-reviews.jsonl,一行一条机器记录。它是下游判断"这个需求评审
 * 过没有、过没过"的**唯一依据**;写给人看的那份 PARAX REVIEW REPORT 只是展示,
 * 不参与任何机器判定。所以这一步跳了,等于这轮评审没发生过。
 *
 * 什么时候写:评审把发现逐条跟用户确认完、plan.md 正文也改完之后,先写台账,
 * 再打仪表盘、再写报告——后两步都是从这份台账里读出来的。
 *
 * 两个评审记的字段不一样,所以这个文件按 skill 生成各自的那条命令:
 * plan-eng-review 多记一个 critical_gaps。
 *
 * 只管这两个评审。其余写台账的地方(review、codex、autoplan、外部意见、对抗步)
 * 各自在自己手册里带着写入块,不走这里。
 *
 * 模板里写 {{PARAX_REVIEW_LOG}},构建时换成这个函数的返回值。
 *
 * 消费方(2 个):
 * - plan-review
 * - plan-eng-review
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
echo '{"type":"${skillName}","plan":"<basename>","ts":"<ISO-8601>","status":"<clean|issues_found>",${counts},"commit":"<short-sha>"}' | bun \${PARAX_ROOT}/bin/parax-review-log.ts write
\`\`\`

Substitute every placeholder from this run's actual findings:
- \`plan\` — the plan-file basename this review ran against (a plan review always
  has one; downstream scopes records to their plan by this field).
- \`ts\` — current ISO-8601 datetime.
${statusRule}
${countLegend}
- \`commit\` — output of \`git rev-parse --short HEAD\` (downstream compares it
  against the then-current HEAD to detect stale reviews).
- \`plan_body_sha256\` — do not supply this field. \`parax-review-log.ts write\` reads
  the named plan and stamps the fingerprint for this review type. The fingerprint excludes
  the generated REPORT; the plan-review fingerprint also excludes engineering-owned sections.
- \`via\` — omit it: a run through this instruction is a standalone run, and absence
  of \`via\` means standalone. Reviews dispatched by autoplan are logged by autoplan's
  own block, which tags them \`"via":"autoplan"\`; the dashboard shows the tag when present.
- \`risk_accepted\` (optional; only when the user knowingly accepts a risk without
  fixing): \`{by, reason, mitigations}\`. \`status\` stays \`issues_found\` (the finding
  is real); this block records a gated acceptance so downstream sees controlled risk.

parax-review-log write validates the JSON and reads the named plan before appending.
Malformed JSON or an unreadable plan is rejected instead of producing evidence that cannot
be tied to the reviewed body. All other substituted fields remain this instruction's job.

Write fails -> retry once. Still fails -> stop and tell user the ledger was not
written. Downstream skills read the ledger record (not the REPORT) to decide
whether a review has run; an unlogged review equals an un-run review, regardless
of what the REPORT says.`;
}
