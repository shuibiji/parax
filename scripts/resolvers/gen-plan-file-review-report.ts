/**
 * @fileoverview 构建计划文件中的固定评审报告更新规则
 */

/**
 * 生成规划评审完成后的计划文件报告规则
 *
 * 由以下 Skills 消费
 * - plan-review
 * - plan-design-review
 * - plan-eng-review
 * - codex
 * @param skillName Skill 名称
 * @returns 台账汇总报告结构和原子替换规则
 */
export function genPlanFileReviewReport(skillName?: string): string {
    if (skillName === "plan-review") {
        return `## Plan File Review Report

After the Dashboard succeeds, have TypeScript render the fixed report body from the same strict
Ledger family:

\`\`\`bash
: "\${PLAN_FILE:?set PLAN_FILE to the selected durable Plan path}"
bun \${PARAX_ROOT}/bin/parax-review-log.ts render-report "$PLAN_FILE" || exit $?
\`\`\`

Retain the printed \`REVIEW_REPORT_TEMP\` path. The renderer validates the selected Plan, keeps only
records bound to its basename, applies the seven-day window, selects the latest record per type, and
writes private canonical Markdown. It owns the fixed Review / Trigger / Why / Runs / Status /
Findings table with Plan Review, Outside Voice, Plan Eng Review, and Plan Design Review rows.
Outside Voice reads only the exact Plan's \`outside-voice\` records with \`phase:"plan-review"\` and
renders \`source\`, \`findings\`, and applicable consensus counts. It also owns the optional
\`OUTSIDE VOICE\` line, verdict, mode, scope counts, and final unresolved-decisions line. The verdict
reflects only the standalone Plan Review result; a missing engineering review never turns it into a
blocking verdict or adds \`eng review required\`. Do not read the Ledger yourself, calculate any
value, or rewrite the generated Markdown.

Publish that body through one new complete Plan revision:

\`\`\`bash
: "\${REVIEW_REPORT_TEMP:?set REVIEW_REPORT_TEMP from render-report}"
bun \${PARAX_ROOT}/bin/parax-plan.ts prepare-revision "$PLAN_FILE" || exit $?
: "\${PLAN_TEMP:?set PLAN_TEMP from prepare-revision}"
bun \${PARAX_ROOT}/bin/parax-plan.ts replace-review-report \\
  "$PLAN_TEMP" "$REVIEW_REPORT_TEMP" || exit $?
bun \${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP" || exit $?
bun \${PARAX_ROOT}/bin/parax-plan.ts publish-revision \\
  "$PLAN_FILE" "$PLAN_TEMP" || exit $?
bun \${PARAX_ROOT}/bin/parax-plan.ts read-published "$PLAN_FILE" || exit $?
rm -f -- "$REVIEW_REPORT_TEMP"
printf 'REVIEW_REPORT_PUBLISHED=%s\\n' "$PLAN_FILE"
\`\`\`

The existing Plan writer owns the \`## PARAX REVIEW REPORT\` heading and preserves an optional
terminal \`## PARAX CASE REPORT\`. A render or revision failure preserves the durable Plan and the
report input needed for diagnosis. An exact rerun renders identical report bytes from the reused
Ledger record and completes the missing publication without duplicating the heading.`;
    }

    return `## Plan File Review Report

After the ledger has been read back in the step above (the Review Status dashboard
in the plan reviews, or this skill's own ledger-read step), also update
**plan.md** itself so review status is visible to anyone reading the plan.

### Detect the plan file

1. Use the exact project plan this run already selected (the active/user-named path or the
   shared locator's safe selection).
2. If this invocation never located one (e.g. a consult against a diff with no
   plan), skip this section silently — not every review runs against a plan.

### Generate the report

Read the review log output you already have from the ledger-read step above.
Parse the JSON array output (the records before \`---HEAD---\`). Each review
type logs different fields:

- **plan-review**: \`status\`, \`unresolved\`, \`issues_found\`, \`commit\`
  → Findings: "{issues_found} issues"
- **plan-design-review**: \`status\`, \`unresolved\`, \`issues_found\`, \`visual_status\`,
  \`design_review_run_id\`, \`approved_mockup_run_ids\`, \`commit\`
  → Findings: "{issues_found} issues, visual {visual_status}, {approved_mockup_run_ids.length} approved runs"
- **plan-eng-review**: \`status\`, \`unresolved\`, \`critical_gaps\`, \`issues_found\`, \`commit\`
  → Findings: "{issues_found} issues, {critical_gaps} critical gaps"
- **review** (diff-scoped code review; can occupy the Eng Review row as "(DIFF)"):
  \`status\`, \`issues_found\`, \`critical\`, \`informational\`, \`quality_score\`, \`commit\`
  → Findings: "{issues_found} issues, quality {quality_score}/10"
- **codex-review**: \`status\`, \`gate\`, \`findings\`, \`findings_fixed\`
  → Findings: "{findings} findings, {findings_fixed}/{findings} fixed"

All fields needed for the Findings column are present in the ledger records.
For the review you just completed, you may use richer details from your own findings
in this conversation. For prior reviews, use the JSONL fields directly — they contain
all required data.

Produce this markdown table:

\\\`\\\`\\\`markdown
## PARAX REVIEW REPORT

| Review | Trigger | Why | Runs | Status | Findings |
|--------|---------|-----|------|--------|----------|
| Plan Review   | \`/plan-review\`        | Direction, premises, scope      | {runs} | {status} | {findings} |
| Design Review | \`/plan-design-review\` | UI/UX decisions and mockups     | {runs} | {status} | {findings} |
| Eng Review    | \`/plan-eng-review\`    | Implementation contract, tests | {runs} | {status} | {findings} |
| Codex Review | \`/codex review\`    | Independent 2nd opinion        | {runs} | {gate}  | {findings} |
\\\`\\\`\\\`

**Plan Review row** — aggregate \`type:"plan-review"\` entries for the current plan
basename. **Design Review row** — aggregate \`type:"plan-design-review"\` entries for the
current plan basename and show \`visual_status\` separately from the overall status.
**Eng Review row** — first scope both types to the current plan basename
(exclude \`plan:"none"\` and other plans' records — the same rule the Review Status
verdict uses), then show whichever is more recent between \`type:"plan-eng-review"\`
and \`type:"review"\` (the diff-scoped code review), appending "(PLAN)" or "(DIFF)" to
the status to distinguish. **Codex Review row** — aggregate \`type:"codex-review"\` entries for this
branch (codex records carry no plan field — a consult against a diff has no plan;
scoping by branch keeps the row visible). Render the \`gate\` field (PASS | FAIL |
advisory) in the Status column.

Below the table, add these lines. **CODEX** and **CROSS-MODEL** are optional (omit when
empty); **VERDICT** is always present:

- **CODEX:** (only if codex-review ran) — one-line summary of codex findings
- **CROSS-MODEL:** (only if both Claude and Codex reviews exist) — overlap analysis
- **VERDICT:** list reviews that are CLEAR (e.g., "Plan + Eng CLEARED — ready to implement").
  If Eng Review is not CLEAR, append "eng review required".

**Unresolved-decisions status (MANDATORY — never omitted; the report's final non-whitespace
line).** After VERDICT, end the report (content under the \`## PARAX REVIEW REPORT\`
heading — a bold label, never a new \`## \` heading; exempt from the "omit when empty"
rule) with exactly one: the exact unbolded line \`NO UNRESOLVED DECISIONS\` (a bolded one
does NOT count), OR a \`**UNRESOLVED DECISIONS:**\` header + one bullet per open item
(last bullet = final line; add \`+ N unresolved from prior reviews\` only when N > 0).
This avoids double-counting: list THIS review's open items from context; for prior reviews
sum \`unresolved\` over the latest fresh row of each type that records it — plan-review,
plan-design-review, and plan-eng-review; \`review\` / \`codex-review\` / \`outside-voice\` /
\`adversarial-review\`
carry no \`unresolved\` field, so they contribute nothing here (dashboard 7-day window, records
scoped to the current plan basename first — same exclusion as the table rows) after you
DROP the current type's row; emit the sentinel only when both are zero.

### Write to the plan file

**PLAN MODE EXCEPTION — ALWAYS RUN:** This writes to the plan file, which is the one
file you are allowed to edit in plan mode. The plan file review report is part of the
plan's living status.

Stage the complete report BODY without the \`## PARAX REVIEW REPORT\` heading in one unique
file under \`\${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/\`. Use the Write tool, not a shell heredoc,
so report content is never interpreted by the shell. Before publication, read the staged body
back and confirm:
- it has the Runs / Status / Findings table and a VERDICT line;
- its final non-whitespace line is the unresolved-decisions status required above;
- it contains no live \`## \` heading.

Then strictly read the current published Plan, prepare one complete revision, update only the staged Plan,
and publish that full revision:

\`\`\`bash
: "\${PLAN_FILE:?set PLAN_FILE to the exact selected plan path}"
: "\${REPORT_TEMP:?set REPORT_TEMP to the staged report-body path}"
bun \${PARAX_ROOT}/bin/parax-plan.ts read-published "$PLAN_FILE" || exit $?
bun \${PARAX_ROOT}/bin/parax-plan.ts prepare-revision "$PLAN_FILE" || exit $?
: "\${PLAN_TEMP:?set PLAN_TEMP from prepare-revision}"
bun \${PARAX_ROOT}/bin/parax-plan.ts replace-review-report "$PLAN_TEMP" "$REPORT_TEMP" || exit $?
bun \${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP" || exit $?
bun \${PARAX_ROOT}/bin/parax-plan.ts publish-revision "$PLAN_FILE" "$PLAN_TEMP" || exit $?
bun \${PARAX_ROOT}/bin/parax-plan.ts read-published "$PLAN_FILE" || exit $?
rm -f -- "$REPORT_TEMP"
printf 'REVIEW_REPORT_PUBLISHED=%s\\n' "$PLAN_FILE"
\`\`\`

Retain the successful \`read-published\` object as \`REPORT_PLAN_SNAPSHOT\`.
\`replace-review-report\` validates the complete revision and builds the next staged content.
\`publish-revision\` atomically replaces that one published Plan. The report update preserves an optional terminal
\`## PARAX CASE REPORT\` and places the review report immediately before it; without CASE, the report
remains terminal. Never delete, append, or reorder these sections with the Edit or Write tool. A
parser or publication failure leaves the published Plan unchanged when publication has not begun and preserves
\`REPORT_TEMP\` plus \`PLAN_TEMP\` for diagnosis. An exact successful rerun is a no-op and cleans its staging.`;
}
