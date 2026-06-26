/**
 * @fileoverview 评审状态速览 resolver——注入到 review/eng-review。
 * 评审写完后读判决台账,在对话里打印三类评审的最新状态 + 需求闭环判定(DONE/IN PROGRESS/
 * OPEN ISSUES,以 review 那条 clean 记录为闭环判据,与 /plan 读同一条台账记录)+ 陈旧检测。
 */
export function genReviewDashboard(): string {
  return `## Review Status

After the verdict is written, read the decision ledger and print the status table:

\`bun \${CLAUDE_PLUGIN_ROOT}/bin/tenet-journal-status.ts <plan-dir>\`

Show the most recent entry per type (plan-review, eng-review, review); ignore entries older
than 7 days.

\`\`\`
+====================================================================+
|                         REVIEW STATUS                              |
+====================================================================+
| Review        | Runs | Last Run            | Status    | Stage     |
|---------------|------|---------------------|-----------|-----------|
| plan-review   |  1   | 2026-03-16 15:00    | clean     | plan      |
| eng-review    |  1   | 2026-03-16 15:02    | clean     | plan(code)|
| review        |  1   | 2026-03-16 16:10    | clean     | post-impl |
+====================================================================+
| VERDICT: DONE — review clean, requirement closed                  |
+====================================================================+
\`\`\`

**Verdict logic** (SF ends at /review's done-marker — there is no /ship). Read the
\`latestCodeReviewClean\` field from the \`journal-status.ts\` output — do NOT eyeball the raw
\`review\` row's status, since a clean row carrying unresolved counts is not a real pass:
- **DONE** — \`latestCodeReviewClean\` is true (latest \`review\` entry is clean AND not
  self-contradictory), within 7 days. /review's own verdict lives in its \`review-<dt>.md\`;
  plan.md's \`## REVIEW REPORT\` is the human-readable record of the plan-stage reviews
  (plan-review + eng-review), not this \`review\` entry.
- **IN PROGRESS** — no clean \`review\` entry yet (\`latestCodeReviewClean\` false and the latest
  \`review\` entry is not "issues_found"). Show what the plan still needs: plan-review and
  eng-review are the required plan-stage reviews; \`review\` closes the requirement.
- **OPEN ISSUES** — the latest \`review\` entry is "issues_found", OR a \`review\` row is
  "clean" but self-contradictory (\`latestCodeReviewClean\` false): unresolved findings remain.

**Staleness:** for an entry whose stored \`commit\` differs from current HEAD, run
\`git rev-list --count <stored-commit>..HEAD\` and note "may be stale — N commits since
review". All entries at HEAD → no staleness note.`;
}
