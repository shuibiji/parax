/**
 * @fileoverview 评审状态速览——注入到 review/plan-review/arch-review。
 * 评审写完后读评审记录,打印各类型评审最新状态 + 闭环判定 + 陈旧检测。
 * 报告落盘段只随 review 注入:plan-review/arch-review 自带报告写入步,再注入会重复写。
 */
export function genReviewDashboard(skillName: string): string {
    const persist = skillName === "review" ? `

### Persist Review Report

After displaying the dashboard, write a structured review report TO the plan file:

1. Read plan.md with the Read tool. Search for \`## REVIEW REPORT\` anywhere.
2. If found, delete the entire existing section — from the heading through the
   next \`## \` heading or end of file, whichever comes first. Mid-file deletion
   is intentional, not a special case; never delete beyond the section. If the
   Edit fails (e.g. a concurrent edit changed the content), re-read and retry once.
3. Append a new \`## REVIEW REPORT\` section as the LAST heading in the file.
4. Verify with the Read tool that \`## REVIEW REPORT\` is the last \`## \` heading;
   if it isn't, repeat steps 2-3 once.

The report MUST contain:
- A table with columns: Review | Runs | Last Run | Status
- An optional **CODEX:** line below the table (only when a codex voice ran — an
  \`adversarial-review\` record with source \`"both"\`, an \`outside-voice\` record
  with source \`"codex"\`, an \`autoplan-voices\` record whose source starts with
  \`"codex"\`, or a \`codex-review\` record) — one-line summary of the codex findings
- An optional **CROSS-MODEL:** line (only when both Claude and codex voices exist) —
  overlap analysis; omit both optional lines when empty
- A VERDICT line summarizing the outcome
- The staleness notes (if any) from above

### Anti-shortcut clause

**If you have ANY non-trivial finding in any review section, the path from finding
to completion goes THROUGH AskUserQuestion.** Writing findings into the report
and skipping the user confirmation step is a known failure mode — the model
explores, finds issues, and dumps them into a deliverable rather than walking the
user through them. Zero findings in every section is the only path that bypasses
AskUserQuestion. If you find yourself wanting to write findings into the plan
before asking, stop and call AskUserQuestion now.` : "";

    return `## Review Status

After writing the review record, read the ledger and print a status table:

\`\`\`bash
bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-review-log.ts read <slug>
\`\`\`

Take the most recent record per type (plan-review / arch-review / review / adversarial-review);
ignore records older than 7 days. \`codex-review\` records are advisory, not a pipeline
phase — they get no table row here; /review's persisted report re-surfaces them via
its CODEX line.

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
- If all reviews match the current HEAD, do not display any staleness notes.${persist}`;
}
