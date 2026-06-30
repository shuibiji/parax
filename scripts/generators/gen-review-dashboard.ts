/**
 * @fileoverview 评审状态速览——注入到 review/arch-review。
 * 评审写完后读评审记录,打印各类型评审最新状态 + 闭环判定 + 陈旧检测。
 */
export function genReviewDashboard(): string {
  return `## Review Status

After writing the review record, read the ledger and print a status table:

\`\`\`bash
bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-review-log.ts read <slug>
\`\`\`

Take the most recent record per type (plan-review / arch-review / review / adversarial-review);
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
| adversarial   |  1   | 2026-03-16 16:05    | clean     | always    |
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

**Staleness detection:**
After displaying the dashboard, check if any existing reviews may be stale:
- For each review entry that has a \`commit\` field: compare it against current HEAD.
  If different, count elapsed commits: \`git rev-list --count <stored-commit>..HEAD\`.
  Display: "Note: {type} review from {date} may be stale — {N} commits since review."
- For entries without a \`commit\` field (legacy entries): display "Note: {type}
  review from {date} has no commit tracking — consider re-running for accurate
  staleness detection."
- If all reviews match the current HEAD, do not display any staleness notes.

### Persist Review Report

After displaying the dashboard, write a structured review report TO the plan file:

1. Read plan.md with the Read tool.
2. Delete any existing \`## REVIEW REPORT\` section and everything after it.
3. Append a new \`## REVIEW REPORT\` section as the LAST heading in the file.

The report MUST contain:
- A table with columns: Review | Runs | Last Run | Status
- A VERDICT line summarizing the outcome
- The staleness notes (if any) from above

### Anti-shortcut clause

**If you have ANY non-trivial finding in any review section, the path from finding
to completion goes THROUGH AskUserQuestion.** Writing findings into the report
and skipping the user confirmation step is a known failure mode — the model
explores, finds issues, and dumps them into a deliverable rather than walking the
user through them. Zero findings in every section is the only path that bypasses
AskUserQuestion. If you find yourself wanting to write findings into the plan
before asking, stop and call AskUserQuestion now.`;
}
