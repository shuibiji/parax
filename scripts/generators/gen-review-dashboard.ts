/**
 * @fileoverview 评审状态速览——注入到 plan-review/plan-eng-review。
 * 台账写完后读回评审记录,打印各类型评审最新状态 + 闭环判定 + 陈旧检测。
 * 报告落盘是独立 token(PLAN_FILE_REVIEW_REPORT),注入 plan-review/
 * plan-eng-review/codex;/review 两段都不带——它落盘自己的独立报告文件。
 */
export function genReviewDashboard(_skillName: string): string {
    return `## Review Status

After writing the review record, read the ledger and print a status table:

\`\`\`bash
bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-review-log.ts read <slug>
\`\`\`

Take the most recent record per type (plan-review / plan-eng-review / review / adversarial-review / outside-voice);
ignore records older than 7 days. The outside-voice row is informational — it never
affects the closure verdict below. \`codex-review\` records are advisory, not a pipeline
phase — they get no table row here; the plan file's \`## PARAX REVIEW REPORT\` (written
below) re-surfaces them via its Codex Review row and CODEX line.

**Source attribution:** If the most recent record for a type has a \`via\` field,
append it to the status label in parentheses. Example: \`plan-review\` with
\`via:"autoplan"\` shows as "clean (via autoplan)". Records without a \`via\` field
are standalone runs — show the bare status.

Note: \`autoplan-voices\` records are audit-trail-only (forensic cross-voice
consensus data). They get no table row and no consumer gates on them.

\`\`\`
+====================================================================+
|                         REVIEW STATUS                              |
+====================================================================+
| Review        | Runs | Last Run            | Status    | Stage     |
|---------------|------|---------------------|-----------|-----------|
| plan-review   |  1   | 2026-03-16 15:00    | clean     | plan      |
| plan-eng-review    |  1   | 2026-03-16 15:02    | clean     | plan(code)|
| review        |  1   | 2026-03-16 16:10    | clean     | post-impl |
| adversarial   |  1   | 2026-03-16 16:05    | clean     | always    |
| outside-voice |  1   | 2026-03-16 15:01    | clean     | plan      |
+====================================================================+
| VERDICT: DONE — review clean, requirement closed                  |
+====================================================================+
\`\`\`

**Closure judgment (the endpoint is /review, there is no /ship).**
Read directly from the parsed ledger records — no derived fields, no pre-computed
verdict. Judge from the raw records:
- Step 1: Scope records to the current plan. For \`review\` records: keep only those
  whose \`plan\` field matches the current plan's basename (standalone records with
  \`plan: "none"\` and records from different plans are excluded). For \`plan-review\`
  / \`plan-eng-review\` records: keep only those whose \`plan\` field matches the current
  plan's basename (the basename prevents cross-plan misattribution).
- Step 2: Take the MOST RECENT (by \`ts\`) record per type FROM the scoped set.
- **DONE** — the most recent scoped \`review\` record has \`status: "clean"\`
  (no blocking findings), no self-contradiction, within 7 days.
- **IN PROGRESS** — no clean \`review\` record in the scoped set (most recent
  scoped \`review\` is absent or not \`clean\`). List what reviews the plan still needs:
  plan-review / plan-eng-review (plan stage, always required); review (closure).
- **OPEN ISSUES** — most recent scoped \`review\` record is \`issues_found\`, or
  is \`clean\` but the findings array still contains unresolved items:
  blocking findings remain.
- **STANDALONE REVIEW** — the RAW (pre-filter) \`type: "review"\` records are non-empty
  AND every one of them has \`plan: "none"\` (no plan existed for any review on this
  branch). Render "VERDICT: STANDALONE REVIEW — review ran without a plan;
  requirement NOT closed." (Plan-bound records filtered out by a wrong basename are
  NOT standalone — they are IN PROGRESS with stale notes.)

**Staleness detection:**
After displaying the dashboard, check if any existing reviews may be stale:
- For each review entry that has a \`commit\` field: compare it against current HEAD.
  If different, count elapsed commits: \`git rev-list --count <stored-commit>..HEAD\`.
  Display: "Note: {type} review from {date} may be stale — {N} commits since review."
- For entries without a \`commit\` field (legacy entries): display "Note: {type}
  review from {date} has no commit tracking — consider re-running for accurate
  staleness detection."
- If all reviews match the current HEAD, do not display any staleness notes`;
}
