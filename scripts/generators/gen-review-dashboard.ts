/**
 * @fileoverview 评审状态速览——注入到 review/arch-review。
 * 评审写完后读评审记录,打印三类评审最新状态 + 闭环判定 + 陈旧检测。
 * 闭环判据 = 最新 review 记录的 status,直接读原始记录(无派生字段);与 /plan 同一份评审记录。
 */
export function genReviewDashboard(): string {
    return `## Review Status

After writing the review record, read the ledger and print a status table:

\`\`\`bash
bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-review-log.ts read <slug>
\`\`\`

Take the most recent record per type (plan-review / arch-review / review);
ignore records older than 7 days.

\`\`\`
+====================================================================+
|                         REVIEW STATUS                              |
+====================================================================+
| Review        | Runs | Last Run            | Status    | Stage     |
|---------------|------|---------------------|-----------|-----------|
| plan-review   |  1   | 2026-03-16 15:00    | clean     | plan      |
| arch-review    |  1   | 2026-03-16 15:02    | clean     | plan(code)|
| review        |  1   | 2026-03-16 16:10    | clean     | post-impl |
+====================================================================+
| VERDICT: DONE — review clean, requirement closed                  |
+====================================================================+
\`\`\`

**Closure judgment (the endpoint is /review, there is no /ship).**
Read directly from the parsed ledger records — no derived fields, no pre-computed
verdict. Judge from the raw records:
- **DONE** — the most recent \`review\` record has \`status: "clean"\`
  (no blocking findings), no self-contradiction, within 7 days.
- **IN PROGRESS** — no clean \`review\` record yet (most recent \`review\`
  is absent or not \`clean\`). List what reviews the plan still needs:
  plan-review / arch-review (plan stage, always required); review (closure).
- **OPEN ISSUES** — most recent \`review\` record is \`issues_found\`, or
  is \`clean\` but the findings array still contains unresolved items:
  blocking findings remain.

**Staleness detection:** compare the record's \`commit\` against current HEAD.
If different → \`git rev-list --count <stored-commit>..HEAD\` and note
"May be stale — N commits since review." All records at HEAD → not stale.`;
}
