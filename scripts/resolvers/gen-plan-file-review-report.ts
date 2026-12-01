/**
 * @fileoverview 构建计划文件中的固定评审报告更新规则
 */

// 两种报告版本共用的发布失败处理
const PUBLISH_FAILURE = `On failure, keep the report input, any remaining revision file, and the diagnostic.
If publication never started or the writer explicitly rejected the revision without writing to the Plan, report that this attempt did not publish and skip the readback.
If the writer succeeded but the final read failed, report both results. Keep the report input;
resume with the missing read, not another publication, once the read error is resolved.

If the writer's outcome is unclear, use \`bun "\${PARAX_ROOT}/bin/parax-plan.ts" read-published "$PLAN_FILE"\`
and compare the terminal report in its \`body\` with this run's report input. If the expected report is in place,
retain that snapshot as \`REPORT_PLAN_SNAPSHOT\` and finish normal cleanup without another write.
If the recovery read fails, report its diagnostic too. While the result remains unclear, stop only work
that needs a verified report. Only after confirming that publication did not take place and resolving the cause
may you finish the unfinished steps, at most once. If that attempt fails, apply the same outcome rules and make no further write.`;

/**
 * 生成规划评审完成后的计划文件报告规则
 *
 * 由以下 Skills 消费
 * - plan-review
 * - plan-design-review
 * - plan-case-review
 * - plan-eng-review
 * - codex
 * @param skillName Skill 名称
 * @returns 台账汇总报告结构和原子替换规则
 */
export function genPlanFileReviewReport(skillName: string): string {
    if (["plan-review", "plan-design-review", "plan-eng-review", "plan-case-review"].includes(skillName)) {
        return `## Plan File Review Report

After displaying the Dashboard from \`REVIEW_OUTPUT\`, publish the already generated body at
\`REVIEW_OUTPUT.reportPath\`. Do not read the Ledger again or regenerate the report. Do not calculate
values or rewrite the generated Markdown.

TypeScript owns the Review / Trigger / Why / Runs / Status / Findings table with Plan Review, Outside
Voice, Plan Eng Review, Plan Design Review, Plan Case Review, and Codex Review rows. The Codex Review row
uses this branch's \`codex-review\` records, which carry no Plan, and says it is this branch's result. Outside Voice includes only the selected Plan's
\`outside-voice\` records with \`phase:"plan-review"\` or \`phase:"plan-eng-review"\`, counting both and
displaying the latest. The report uses the latest fresh Plan Review,
Plan Design Review, Plan Case Review, and Plan Eng Review to list clean reviews.
It appends \`eng review required\` when Eng Review is not clean and not skipped globally. This summary
neither changes any review's status nor requires another review to pass before this Skill completes.
TypeScript also owns the applicable CODEX summary, VERDICT, MODE, SCOPE, and the final unresolved-decisions
status: the unbolded \`NO UNRESOLVED DECISIONS\`, or a \`**UNRESOLVED DECISIONS:**\` block with one bullet per
open item the Review Status step passed for this review, followed by \`+ N unresolved from prior reviews\`
when the other review types' latest fresh records still leave N > 0 unresolved. The CROSS-MODEL line appears only when
the Review Status step passed a one-line overlap analysis to render-report; TypeScript places it before VERDICT.

Set \`REVIEW_REPORT_TEMP\` to the exact \`REVIEW_OUTPUT.reportPath\`, then prepare a new complete revision:

\`\`\`bash
: "\${PLAN_FILE:?set PLAN_FILE to the selected durable Plan path}"
: "\${REVIEW_REPORT_TEMP:?set REVIEW_REPORT_TEMP to REVIEW_OUTPUT.reportPath}"
bun "\${PARAX_ROOT}/bin/parax-plan.ts" prepare-revision "$PLAN_FILE" || exit $?
\`\`\`

Retain the returned exact \`PLAN_TEMP\` path as \`REPORT_PLAN_TEMP\`, then publish:

\`\`\`bash
: "\${REPORT_PLAN_TEMP:?set REPORT_PLAN_TEMP from prepare-revision}"
bun "\${PARAX_ROOT}/bin/parax-plan.ts" replace-review-report \\
  "$REPORT_PLAN_TEMP" "$REVIEW_REPORT_TEMP" || exit $?
bun "\${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$REPORT_PLAN_TEMP" || exit $?
bun "\${PARAX_ROOT}/bin/parax-plan.ts" publish-revision \\
  "$PLAN_FILE" "$REPORT_PLAN_TEMP" || exit $?
REPORT_PLAN_SNAPSHOT=$(bun "\${PARAX_ROOT}/bin/parax-plan.ts" read-published "$PLAN_FILE") || exit $?
printf '%s\\n' "$REPORT_PLAN_SNAPSHOT"
rm -f -- "$REVIEW_REPORT_TEMP" || printf 'Report published; temporary file cleanup failed: %s\\n' "$REVIEW_REPORT_TEMP" >&2
\`\`\`

The existing Plan writer owns the unique terminal \`## PARAX REVIEW REPORT\` heading. Do not retain a
\`## PARAX CASE REPORT\` node. The Plan Case Review row uses actual same-Plan records and keeps the exact
independent CASE file link in its Findings cell, labeled with its actual filename. The link alone is not review or implementation evidence.
Other review updates preserve or regenerate that same correct link without copying BDD into the Plan. Retain the strict \`REPORT_PLAN_SNAPSHOT\`. A revision failure preserves the report input
for diagnosis; do not remove it before publication and strict readback succeed.

${PUBLISH_FAILURE}`;
    }

    return `## Plan File Review Report

Update the selected Plan only when the caller allows publication. If no Plan was selected or the user
requested read-only output, skip this section silently.

### Generate the report

Use the caller's verified ledger array (the JSON before \`---HEAD---\`) and its selected Plan snapshot.
Each review type logs different fields:

- **plan-review**: \`status\`, \`unresolved\`, \`critical_gaps\`, \`issues_found\`, \`mode\`,
  \`scope_proposed\`, \`scope_accepted\`, \`scope_deferred\`, \`commit\`
  → If \`scope_proposed\` is positive: "{scope_proposed} proposals, {scope_accepted} accepted, {scope_deferred} deferred"
  → If \`scope_proposed\` is zero: "mode: {mode}, {critical_gaps} critical gaps"
- **plan-design-review**:
  - Standalone: \`status\`, \`initial_score\`, \`overall_score\`, \`unresolved\`,
    \`decisions_made\`, \`commit\`
    → Findings: "score {initial_score}/10 → {overall_score}/10, {unresolved} unresolved, {decisions_made} decisions"
  - \`via:"autoplan"\`: \`status\`, \`issues_found\`, \`unresolved\`, \`commit\`
    → Findings: "{issues_found} issues, {unresolved} unresolved"
    Do not invent scores or decision counts for Autoplan records.
- **plan-eng-review**: \`status\`, \`unresolved\`, \`critical_gaps\`, \`issues_found\`, \`commit\`
  → Findings: "{issues_found} issues, {critical_gaps} critical gaps"
- **plan-case-review**: \`status\`, \`unresolved\`, \`issues_found\`, \`commit\`
  → Findings: "{issues_found} issues, {unresolved} unresolved" plus the exact independent CASE link when the file exists
- **codex-review**: \`status\`, \`gate\`, \`findings\`, \`findings_fixed\`
  → Findings: "{findings} findings, {findings_fixed}/{findings} fixed"

All fields needed for the Findings column are present in the ledger records.
For the review you just completed, you may use richer details from your own findings
in this conversation. For prior reviews, use the JSONL fields directly — they contain
all required data.

For each row, first apply the Plan or branch scope described below and discard records older than seven days.
Set Runs to the number of remaining records and take Status and Findings from the latest remaining record of that type.
Use those selected results for VERDICT; a row with no remaining records is not run.

Produce this markdown table:

\`\`\`markdown
## PARAX REVIEW REPORT

| Review | Trigger | Why | Runs | Status | Findings |
|--------|---------|-----|------|--------|----------|
| Plan Review   | \`/parax-plan-review\`        | Direction, premises, scope      | {runs} | {status} | {findings} |
| Outside Voice | Plan Review or Eng Review | Independent feedback on the selected Plan | {runs} | {status} | {findings} |
| Design Review | \`/parax-plan-design-review\` | UI/UX decisions and mockups     | {runs} | {status} | {findings} |
| Plan Case Review | \`/parax-plan-case-review\` | Confirmed business scenarios | {runs} | {status} | {findings and CASE link} |
| Eng Review    | \`/parax-plan-eng-review\`    | Implementation contract, tests | {runs} | {status} | {findings} |
| Codex Review | \`/parax-codex review\`    | Independent 2nd opinion        | {runs} | {gate}  | {findings} |
\`\`\`

**Plan Review row** — aggregate \`type:"plan-review"\` entries for the current plan
basename. **Design Review row** — aggregate \`type:"plan-design-review"\` entries for the
current plan basename and use the matching standalone or Autoplan field set above.
**Outside Voice row** — use only the selected Plan's \`type:"outside-voice"\` records with
\`phase:"plan-review"\` or \`phase:"plan-eng-review"\`. Exclude branch audits and audit records from the
paired external reviews run during orchestration. Count both phases together within the seven-day window
and show Status and Findings from the latest qualifying record. If none qualify, mark the row as not run.
**Plan Case Review row** — use actual \`type:"plan-case-review"\` records bound to this exact Plan.
Use the selected \`PLAN_SNAPSHOT.body\` to check the existing report reference against the exact CASE path.
If both the file and its reference are absent, omit the link.
Read an existing CASE before including its link. Report a mismatched reference, a missing referenced file,
or an actual read failure. Leave the Plan unchanged rather than dropping the reference or choosing another CASE.
For an existing readable CASE, preserve or regenerate the ordinary Markdown link to its actual absolute path
\`\${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/<user>--<branch>-case-<YYYYMMDD>-<HHMMSS>.md\` in Findings.
Derive this filename from the selected Plan. Replace only the trailing Plan artifact type
\`-plan-\` with \`-case-\`, not occurrences in the user or branch name; retain its date and time.
Display the actual filename as the link text.
Missing review records do not mean the review ran; a file link proves neither review success nor application
implementation. Do not duplicate BDD or create a Case report node.
**Eng Review row** — aggregate \`type:"plan-eng-review"\` entries for the current plan
basename. **Codex Review row** — aggregate \`type:"codex-review"\` entries for this
branch (codex records carry no plan field — a consult against a diff has no plan;
scoping by branch keeps the row visible), and say in the row that it is this branch's result.
Render the \`gate\` field (pass | fail | advisory) in the Status column.

Below the table, add these lines. **CODEX** and **CROSS-MODEL** are optional (omit when
empty); **VERDICT** is always present:

- **CODEX:** Summarize the fixes from the latest record selected for the Codex Review row in one line. Omit this line if the row has no selected record. If only counts are available, say how many findings were fixed out of the total.
- **CROSS-MODEL:** (only if both Claude and Codex reviews exist and this session shows their findings) — overlap analysis
- **VERDICT:** list reviews whose latest selected record has \`status:"clean"\` (e.g., "Plan + Eng CLEARED — ready to implement").
  If the latest Eng Review is clean, no configuration lookup is needed. Otherwise, including when there is no
  fresh Eng Review, reuse this run's successful \`skip_eng_review\` result if available. Only if there is no such result, read it with
  \`bun "\${PARAX_ROOT}/bin/parax-config.ts" get skip_eng_review\`. Append "eng review required" unless the successful result is \`true\`.
  If the lookup fails, report its error, keep the verified rows, and leave the Plan unchanged until the verdict can be completed.

**Unresolved-decisions status (MANDATORY — never omitted; the report's final non-whitespace
line).** After VERDICT, end the report (content under the \`## PARAX REVIEW REPORT\`
heading — a bold label, never a new \`## \` heading; exempt from the "omit when empty"
rule) with exactly one: the exact unbolded line \`NO UNRESOLVED DECISIONS\` (a bolded one
does NOT count), OR a \`**UNRESOLVED DECISIONS:**\` header + one bullet per open item
(last bullet = final line; add \`+ N unresolved from prior reviews\` only when N > 0).
This avoids double-counting: list THIS review's open items from context; for prior reviews
sum \`unresolved\` over the latest fresh row of each type that records it — plan-review,
plan-design-review, plan-case-review, and plan-eng-review; \`review\` / \`codex-review\` / \`outside-voice\` /
\`adversarial-review\`
carry no \`unresolved\` field, so they contribute nothing here (dashboard 7-day window, records
scoped to the current plan basename first — same exclusion as the table rows) after you
DROP the current type's row; emit the sentinel only when both are zero.

### Write to the plan file

Stage the complete report BODY without the \`## PARAX REVIEW REPORT\` heading in one unique
file under \`\${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/\`. Use the Write tool, not a shell heredoc,
so report content is never interpreted by the shell. Keep all second-level headings out of the report body.

Prepare a complete revision from the selected Plan:

\`\`\`bash
: "\${PLAN_FILE:?set PLAN_FILE to the exact selected plan path}"
: "\${REPORT_TEMP:?set REPORT_TEMP to the staged report-body path}"
bun "\${PARAX_ROOT}/bin/parax-plan.ts" prepare-revision "$PLAN_FILE" || exit $?
\`\`\`

Retain the returned exact \`PLAN_TEMP\` path, then publish:

\`\`\`bash
: "\${PLAN_TEMP:?set PLAN_TEMP from prepare-revision}"
bun "\${PARAX_ROOT}/bin/parax-plan.ts" replace-review-report "$PLAN_TEMP" "$REPORT_TEMP" || exit $?
bun "\${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$PLAN_TEMP" || exit $?
bun "\${PARAX_ROOT}/bin/parax-plan.ts" publish-revision "$PLAN_FILE" "$PLAN_TEMP" || exit $?
REPORT_PLAN_SNAPSHOT=$(bun "\${PARAX_ROOT}/bin/parax-plan.ts" read-published "$PLAN_FILE") || exit $?
printf '%s\\n' "$REPORT_PLAN_SNAPSHOT"
rm -f -- "$REPORT_TEMP" || printf 'Report published; temporary file cleanup failed: %s\\n' "$REPORT_TEMP" >&2
printf 'REVIEW_REPORT_PUBLISHED=%s\\n' "$PLAN_FILE"
\`\`\`

Retain the successful \`read-published\` object as \`REPORT_PLAN_SNAPSHOT\`.
\`replace-review-report\` validates the complete revision and builds the next staged content.
\`publish-revision\` atomically replaces that one published Plan. The unique Review Report is the last second-level section;
there is no \`## PARAX CASE REPORT\` node. Keep the independent CASE unchanged. Never delete, append, or reorder these sections with the Edit or Write tool.

${PUBLISH_FAILURE}`;
}
