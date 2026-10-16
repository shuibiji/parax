/**
 * @fileoverview 构建评审台账的状态表和发布准入结论
 */

/**
 * 生成评审台账写入后的状态展示规则
 *
 * 由以下 Skills 消费
 * - plan-review
 * - plan-design-review
 * - plan-eng-review
 * - design-review
 * - ship
 * @param skillName Skill 名称
 * @returns 评审记录范围状态表和发布准入规则
 */
export function genReviewDashboard(skillName: string): string {
    if (["plan-review", "plan-design-review", "plan-eng-review", "plan-case-review"].includes(skillName)) {
        return `## Review Status

After writing the current review record, generate the Dashboard and Review Report together:

\`\`\`bash
: "\${PLAN_FILE:?set PLAN_FILE to the selected durable Plan path}"
bun \${PARAX_ROOT}/bin/parax-review-log.ts render-report "$PLAN_FILE" || exit $?
\`\`\`

Retain the complete returned object as \`REVIEW_OUTPUT\`. Its closed shape is
\`{"dashboard":"<complete generated text>","reportPath":"<exact managed report path>"}\`.
Display \`REVIEW_OUTPUT.dashboard\` verbatim before the Plan File Review Report step publishes
\`REVIEW_OUTPUT.reportPath\`. Both outputs come from one strict Ledger read and the same filtered records;
the report file has already passed strict readback. A failure stops both outputs; never use a partial result.

The command strictly reads every Review Ledger candidate, keeps only records bound to this exact Plan,
ignores records older than seven days, selects the latest record per type, counts runs, and computes
commit drift. The rows are Plan Review, Outside Voice, Plan Eng Review, Plan Design Review, and Plan Case Review.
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

After writing the review record, read the ledger and print a status table:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-review-log.ts read || exit $?
\`\`\`

The command returns a validated empty array when the optional ledger family is absent. A non-zero
exit means an existing ledger is malformed, ambiguous, or unreadable: STOP and report the concrete
error. Never turn that failure into an empty history or continue from partial records.

The output is JSON records followed by a \`---HEAD---\` marker and the current HEAD
commit hash. Parse the records BEFORE the marker as the ledger; take the line AFTER
it as the current HEAD (the staleness check below needs it — do not shell out for it
again).

**Which records feed which row.** Records carry a \`plan\` field only when the review
was bound to a plan:
- \`review\` / \`plan-review\` / \`plan-design-review\` / \`plan-eng-review\` / \`plan-case-review\` — scope to the CURRENT plan: keep only
  records whose \`plan\` matches the current plan's basename. (Records from a different
  plan on the same branch, and standalone records with \`plan: "none"\`, are excluded —
  the basename is what prevents cross-plan misattribution.)
- \`design-review\` — with a current Plan, keep only rows whose \`plan\` matches it; without a
  current Plan, keep only branch-scoped rows with no Plan binding. Preserve the exact audit/report
  pointer in the displayed row.
- \`outside-voice\` — a row with a \`plan\` field belongs only to that exact Plan. Exclude rows
  bound to another Plan, and exclude all Plan-bound rows when no Plan is selected. Rows without
  a \`plan\` field are branch-scoped; keep only those from the current branch.
- \`design-review-lite\` / \`adversarial-review\` — these carry NO \`plan\` field;
  they are branch-scoped by nature. Take the most recent per type on this branch.

Then take the most recent record per type from the set you just scoped, and ignore
records older than 7 days.

The outside-voice row is informational — it never affects the verdict below.
The \`plan-design-review\`, \`design-review\`, \`design-review-lite\`, and \`plan-case-review\` rows are separate,
informational planning or Design evidence. None grants ship clearance, replaces \`plan-eng-review\`, or replaces
the plan-scoped code \`review\` row.
\`codex-review\` records are advisory, not a pipeline phase — they get no table row here;
the plan file's \`## PARAX REVIEW REPORT\` (written below) re-surfaces them via its Codex
Review row and CODEX line.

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
| plan-review        |  1   | 2026-03-16 15:00    | clean     | plan      |
| plan-design-review |  1   | 2026-03-16 15:01    | clean     | plan(info)|
| plan-eng-review    |  1   | 2026-03-16 15:02    | clean     | plan(code)|
| design-review      |  1   | 2026-03-16 16:00    | issues    | rendered  |
| design-review-lite |  1   | 2026-03-16 16:08    | clean     | static    |
| review        |  1   | 2026-03-16 16:10    | clean     | post-impl |
| adversarial   |  1   | 2026-03-16 16:05    | clean     | always    |
| outside-voice |  1   | 2026-03-16 15:01    | clean     | plan      |
+====================================================================+
| VERDICT: CLEARED — clean review; plan and optional CASE accepted |
+====================================================================+
\`\`\`

**Verdict (two states): CLEARED / NOT CLEARED — clearance for /ship. /review grants
clearance; /ship delivers (merge base, version, push, PR).**
Judge from the raw records you parsed above — no derived fields, no pre-computed verdict:

Before judging a plan-scoped review row, run \`parax-plan.ts read-published\` once against the
exact current selected Plan and retain the object as \`DASHBOARD_PLAN_SNAPSHOT\`. A parser failure means
the Plan is unreadable or malformed and therefore NOT CLEARED. Read the exact independent CASE at
\`\${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/<user>--<branch>-case-<YYYYMMDD>-<HHMMSS>.md\`.
Derive this filename from the selected Plan. Replace only the trailing Plan artifact type
\`-plan-\` with \`-case-\`, not occurrences in the user or branch name; retain its date and time.
Check its ordinary Markdown link in the Plan Case Review report row using the actual filename as the label.
Do not select the latest file or read CASE from a Plan snapshot field. Only both file and reference absent
means no CASE. A wrong reference, missing referenced file, unreadable body or malformed content is an error,
not absence. Validate the actual full body with the existing \`checkCaseShape\` and \`checkCaseVisualTargets\`,
using the complete current snapshot's approved mockup paths. A valid Plan snapshot or an old review result
never substitutes for reading and validating the current independent CASE.

- **CLEARED** — the most recent plan-scoped \`review\` record has \`status: "clean"\`, is
  within 7 days, its \`commit\` matches the current HEAD from the \`---HEAD---\` trailer,
  AND — when CASE is present — its non-empty \`cases\` array has one entry per scenario with
  both \`implemented: true\` and \`asserted: true\`. The branch is cleared for /ship.
- **NOT CLEARED** — anything else. Say which:
  - no \`review\` record for this plan → the plan still needs review;
  - the most recent one is \`issues_found\` → blocking findings remain;
  - it is older than 7 days → stale by time;
  - **its \`commit\` is not the current HEAD** → code landed after that review; what it
    cleared is not what is on the branch now. A clean review of an older commit does not
    clear the commits that followed it.
  - **some \`cases\` entry has \`implemented: false\`** → a scenario the plan asked for was
    never built. Name each one by its \`id\`. \`status: "clean"\` does not cover this: that
    field reports whether the code that EXISTS has findings, so a scenario nobody wrote
    produces no finding at all.
  - **some \`cases\` entry has \`asserted: false\`** → the scenario was built but no test
    fails when its Then is broken. Name each one by its \`id\`. Shipping it means the
    behaviour is unguarded from the next commit onward.

  A record with no \`cases\` field is allowed only when the selected Plan has no independent CASE.
  When CASE exists, a missing or empty \`cases\` array is NOT CLEARED: the required scenario walk
  did not happen. CASE absence never waives the full-plan review; that remains primary.

  List what the plan still needs (plan-review / plan-eng-review at the plan stage; review to clear).

**Standalone reviews grant no plan-scoped clearance.** A \`review\` record with \`plan: "none"\`
is an audit trail — it never produces CLEARED (this verdict is plan-scoped; a plan-less
/ship run relies on its own pre-merge review instead). If every \`type: "review"\` record on
this branch is standalone, render "VERDICT: NOT CLEARED — no plan-scoped review on this
branch."

**Staleness detection:**
After displaying the table, check whether any shown review may be stale:
- For each shown row, compare its \`commit\` against the HEAD read from the
  \`---HEAD---\` trailer. If they differ, count the commits since:
  \`git rev-list --count <stored-commit>..HEAD\`.
  Display: "Note: {type} review from {date} may be stale — {N} commits since review."
- If every shown record matches the current HEAD, display no staleness notes.`;
}
