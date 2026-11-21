/**
 * @fileoverview 构建评审台账的状态表和发布准入结论
 */

/**
 * 生成评审台账的状态展示规则
 *
 * 由以下 Skills 消费
 * - plan-review
 * - plan-design-review
 * - plan-eng-review
 * - ship
 * @param skillName Skill 名称
 * @returns 评审记录范围状态表和发布准入规则
 */
export function genReviewDashboard(skillName: string): string {
    if (["plan-review", "plan-design-review", "plan-eng-review", "plan-case-review"].includes(skillName)) {
        return `## Review Status

After writing the current review record, generate the Dashboard and Review Report together. When both
Claude and Codex reviewed and this session shows how their findings compare, set \`CROSS_MODEL\` to that
overlap analysis in one line; otherwise leave it empty. TypeScript prints it as the report's CROSS-MODEL
line before VERDICT; the Dashboard does not show it. Pass each open decision as one single-line argument in the user's language,
for example \`--unresolved "$OPEN_ITEM"\` with the text stored in \`OPEN_ITEM\`. Add one such argument per item
before \`|| exit $?\`; omit the option when nothing is open. TypeScript lists these items in the report's final unresolved-decisions status
together with the unresolved count from the other review types; the Dashboard does not show them.

\`\`\`bash
: "\${PLAN_FILE:?set PLAN_FILE to the selected durable Plan path}"
bun "\${PARAX_ROOT}/bin/parax-review-log.ts" render-report "$PLAN_FILE" --review ${skillName} \\
  --cross-model "\${CROSS_MODEL:-}" || exit $?
\`\`\`

Retain the complete returned object as \`REVIEW_OUTPUT\`. Its closed shape is
\`{"dashboard":"<complete generated text>","reportPath":"<exact managed report path>"}\`.
Display \`REVIEW_OUTPUT.dashboard\` verbatim before the Plan File Review Report step publishes
\`REVIEW_OUTPUT.reportPath\`. Both outputs come from one strict Ledger read and share the same fresh Plan-bound records;
the Report also includes fresh branch-scoped Codex evidence. The report file has already passed strict
readback. A failure stops both outputs; never use a partial result. If the inputs change, regenerate
using the current exact Plan and review inputs.

The command strictly reads every Review Ledger candidate. For the Dashboard, it keeps only records
bound to this exact Plan, ignores records older than seven days, selects the latest record per type,
counts runs, and computes commit drift. The rows are Plan Review, Outside Voice, Plan Eng Review, Plan Design Review, and Plan Case Review.
Case shows its actual runs, status, findings and unresolved count; it grants no Ship clearance.
Case outside results are excluded from the planning Outside Voice row.
Outside Voice combines the exact Plan's \`outside-voice\` records with
\`phase:"plan-review"\` or \`phase:"plan-eng-review"\`, counts both, and displays the latest. Its
status displays \`source\`, \`findings\`, and the consensus counts, which are zero for these single-source
records. Branch-scoped Outside Voice rows from other phases do not feed
this Dashboard. \`autoplan-voices\` and \`design-outside-voices\` are audit-only and do not feed the
Dashboard, Report, or gates. The Dashboard also displays the effective \`skip_eng_review\` value
without changing any review status.

Standalone Plan Design Review's Status cell shows its status, initial and final scores, unresolved count, and
decisions made. Autoplan design records display their status and source without fabricated scores. TypeScript owns the five table columns, row order, status labels, mode, configuration
value, and final bytes. Do not parse JSONL, calculate counts, shell out for another HEAD, or rebuild
the Dashboard in model output.

A missing Ledger family is a valid empty history. A malformed, ambiguous, or unreadable Ledger is a
hard failure: STOP and report the concrete error. Never turn malformed history into an empty table.`;
    }

    return `## Review Status

Read the existing ledger and print a status table:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-review-log.ts" read || exit $?
\`\`\`

The command returns a validated empty array when the optional ledger family is absent. A non-zero
exit means an existing ledger is malformed, ambiguous, or unreadable: STOP and report the concrete
error. Never turn that failure into an empty history or continue from partial records.

The output is JSON records followed by a \`---HEAD---\` marker and the current HEAD
commit hash. Parse the records BEFORE the marker as the ledger; take the line AFTER
it as the current HEAD (the staleness check below needs it — do not shell out for it
again).

**Which records feed which row.** For a standalone \`review\`, \`plan: "none"\` means the record is not bound to a Plan.
- \`review\` / \`plan-review\` / \`plan-design-review\` / \`plan-eng-review\` / \`plan-case-review\` — with a current
  Plan, keep only records whose \`plan\` matches its basename (records from a different plan and
  standalone records with \`plan: "none"\` are excluded — the basename is what prevents cross-plan
  misattribution). Without a current Plan, keep only this branch's records without a Plan binding.
- \`design-review\` — with a current Plan, keep only rows whose \`plan\` matches it; without a
  current Plan, keep only branch-scoped rows with no Plan binding. Preserve the exact audit/report
  pointer in the displayed row.
- \`outside-voice\` — a row with a \`plan\` field belongs only to that exact Plan. Exclude rows
  bound to another Plan, and exclude all Plan-bound rows when no Plan is selected. Rows without
  a \`plan\` field are branch-scoped; keep only those from the current branch.
- \`design-review-lite\` / \`adversarial-review\` / \`codex-review\` — these carry NO \`plan\` field;
  they are branch-scoped by nature. Use records from this branch.

Keep all scoped records from the last seven days for run counts and clearance. Select the latest only for display.

**Rows.** For the Eng Review row, show whichever is more recent between \`review\` (diff-scoped code
review) and \`plan-eng-review\` (plan-stage engineering review), and append "(DIFF)" or "(PLAN)" to the
status. The Plan Review row shows \`plan-review\`. For the Design Review row, show whichever is more
recent between \`plan-design-review\` (full Plan design review) and \`design-review-lite\` (code-level
check), and append "(FULL)" or "(LITE)". The Plan Case Review row shows \`plan-case-review\`, and the
Page Design Review row shows \`design-review\` (running-page audit). For the Adversarial row, show
whichever is more recent between \`adversarial-review\` and \`codex-review\`. The Outside Voice row
shows \`outside-voice\`. Runs counts the fresh scoped records of the row's types.

Only Eng Review is required. The other rows are informational planning, Design, Codex, or outside
evidence. None grants ship clearance, replaces \`plan-eng-review\`, or replaces the plan-scoped code
\`review\` record.

**Source attribution:** If the most recent record for a type has a \`via\` field,
append it to the status label in parentheses. Example: \`plan-review\` with
\`via:"autoplan"\` shows as "clean (via autoplan)", and \`plan-eng-review\` with \`via:"autoplan"\`
in the Eng Review row shows as "clean (PLAN via autoplan)". Records without a \`via\` field
are standalone runs: show the status with no source, keeping the row's type label, for example
"clean (DIFF)".

Note: \`autoplan-voices\` and \`design-outside-voices\` records are audit-trail-only (forensic
cross-voice data). They get no table row and no consumer gates on them.

\`\`\`
+===========================================================================+
|                               REVIEW STATUS                               |
+===========================================================================+
| Review             | Runs | Last Run            | Status       | Required |
|--------------------|------|---------------------|--------------|----------|
| Eng Review         | 1    | 2026-03-16 16:10    | clean (DIFF) | YES      |
| Plan Review        | 1    | 2026-03-16 15:00    | clean        | no       |
| Design Review      | 1    | 2026-03-16 16:08    | clean (LITE) | no       |
| Plan Case Review   | 0    | —                   | —            | no       |
| Page Design Review | 1    | 2026-03-16 16:00    | issues       | no       |
| Adversarial        | 1    | 2026-03-16 16:05    | clean        | no       |
| Outside Voice      | 1    | 2026-03-16 15:01    | clean        | no       |
+===========================================================================+
| VERDICT: CLEARED — engineering review clean                               |
+===========================================================================+
\`\`\`

**Independent CASE evidence.** With a current Plan, use the strict \`PLAN_SNAPSHOT\` retained when that Plan was selected. Read the exact independent CASE at
\`\${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/<user>--<branch>-case-<YYYYMMDD>-<HHMMSS>.md\`.
Derive this filename from the selected Plan. Replace only the trailing Plan artifact type
\`-plan-\` with \`-case-\`, not occurrences in the user or branch name; retain its date and time.
If the Plan Case Review report row links to the CASE, check the target and the filename used as its label.
Use an existing CASE even if the report does not link to it yet.
Do not select the latest file or read CASE from a Plan snapshot field. Only both file and reference absent
means no CASE. A wrong reference, missing referenced file, unreadable body or malformed content is an error,
not absence. Validate the actual full body with the existing \`checkCaseShape\` and \`checkCaseVisualTargets\`,
using the complete current snapshot's approved mockup paths, and show the validated evidence. A Plan read
failure or a CASE error is reported on its own; neither CASE evidence nor a CASE error changes the verdict.

**Verdict (two states): CLEARED / NOT CLEARED — clearance for \`/parax-ship\`.** Read the setting once:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-config.ts" get skip_eng_review
\`\`\`

If the setting read fails, report the exit status and error and keep the ledger rows. A fresh clean
engineering record still clears the review; otherwise leave the verdict unconfirmed. Do not assume the global skip is enabled or disabled.

Judge from the scoped raw records you parsed above — no derived fields, no pre-computed verdict:

- **CLEARED** — within 7 days, at least one scoped \`review\` or \`plan-eng-review\` record has
  \`status: "clean"\`, or \`skip_eng_review\` is \`true\` (show the engineering row as \`SKIPPED (global)\`).
- **NOT CLEARED** — with the global skip disabled, say why: no scoped engineering record, all such records are older than seven days, or none of the fresh ones is clean.
  List what is still needed (plan-eng-review at the plan stage, or review).

Design, Case, Codex and Outside Voice records are displayed only; none of them grants or blocks clearance.

**Staleness notes** (shown after the table; they never change the verdict):
- For each row with a review record, compare its \`commit\` against the HEAD read from the \`---HEAD---\` trailer. If they
  differ, count the commits since: \`git rev-list --count <stored-commit>..<returned-head>\`, using the commit from the trailer. If the trailer says \`unknown\`, report the distance as unknown without running that command.
  Display: "Note: {type} review from {date} may be stale — {N} commits since review."
- If that count fails because the stored commit is no longer in the history, display
  "Note: {type} review from {date} — commit distance unknown, may be stale." Do not fail, and keep every other row.
- If every shown record matches the current HEAD, display no staleness notes.`;
}
