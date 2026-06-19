/**
 * @fileoverview 评审就绪仪表盘 resolver——注入到 review/eng-review。
 * 评审写完后读判决台账,一屏展示三类评审的最新状态 + 陈旧检测。
 */
export function genReviewDashboard(): string {
  return `## Review Readiness Dashboard

After the verdict is written, read the decision log and display the dashboard:

\`bun \${CLAUDE_PLUGIN_ROOT}/bin/decisions.ts status <plan-dir>\`

Show the most recent entry per type (plan-review, eng-review, review); ignore entries older
than 7 days.

\`\`\`
+====================================================================+
|                    REVIEW READINESS DASHBOARD                      |
+====================================================================+
| Review        | Runs | Last Run            | Status    | Required  |
|---------------|------|---------------------|-----------|-----------|
| plan-review   |  1   | 2026-03-16 15:00    | clean     | always    |
| eng-review    |  1   | 2026-03-16 15:02    | clean     | when code |
| review        |  1   | 2026-03-16 16:10    | clean     | post-impl |
+====================================================================+
| VERDICT: CLEARED — required reviews passed                         |
+====================================================================+
\`\`\`

**Verdict logic:**
- **CLEARED** — every review required at this stage has a "clean" entry within 7 days.
- **NOT CLEARED** — a required review is missing, stale (>7 days), or has open issues.
- A plan-stage run requires plan-review (and eng-review when the code signal is true); a
  post-implementation run also requires review.

**Staleness:** for an entry whose stored \`commit\` differs from current HEAD, run
\`git rev-list --count <stored-commit>..HEAD\` and note "may be stale — N commits since
review". All entries at HEAD → no staleness note.`;
}
