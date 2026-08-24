export function genDesignReviewPolicy(): string {
    return `## Running-page Review Policy

A running real page is required. With a selected Plan, freeze its exact path and use the Plan basename
as optional comparison identity. Without a Plan, require an exact URL or an exact local start command;
do not reinterpret the missing Plan as a prerequisite failure. An exact finalized run comparison is
optional. List candidates and ask when the user did not supply one; record \`no prototype comparison\`
instead of selecting the newest. When a finalized comparison is selected, read that exact run before
creating the audit:

\`\`\`bash
DESIGN_RUN_DIR="<exact-finalized-run-dir>" \\
bun \${PARAX_ROOT}/bin/parax-design.ts finalized read
\`\`\`

Choose one explicit mode:

- **Full:** every dimension and relevant page;
- **Quick:** first impression, primary page, primary interaction, and four widths;
- **Deep:** every dimension, interaction state, and cross-page consistency;
- **Diff-aware:** only changed frontend surfaces plus shared-system impact;
- **Regression:** exact previously reported issues and their neighboring states.

Fix mode requires a clean worktree before source edits. Report-only mode never edits source. A mode
choice never authorizes credentials, secret-bearing URLs, or destructive browser actions.

Create one audit before browser work:

\`\`\`bash
DESIGN_AUDIT_ID="<stable-audit-id>" \\
DESIGN_AUDIT_URL="<exact-running-url>" \\
DESIGN_AUDIT_COMPARE_PLAN="<optional-plan-basename>" \\
DESIGN_AUDIT_COMPARE_MOCKUP="<optional-approved-run-id>" \\
DESIGN_AUDIT_COMPARE_FINALIZED="<optional-finalized-run-id>" \\
bun \${PARAX_ROOT}/bin/parax-design.ts audit create
\`\`\`

Use the project browser runtime for the entire run so authenticated Profile, tab, Console, and network
state survive iteration. Navigate and inspect with the production CLI, not ad-hoc Playwright scripts:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-browser.ts goto "<exact-running-url>"
bun \${PARAX_ROOT}/bin/parax-browser.ts responsive "<audit-screenshot-directory>" --widths "375,768,1024,1440"
bun \${PARAX_ROOT}/bin/parax-browser.ts snapshot
bun \${PARAX_ROOT}/bin/parax-browser.ts console
bun \${PARAX_ROOT}/bin/parax-browser.ts network
\`\`\`

Run the applicable dimensions in this order: First Impression, Design System Extraction,
Page-by-Page Visual Audit, Interaction Flow, Cross-Page Consistency, then Report, Scoring, and
Regression. Check hierarchy, typography, color, spacing, layout, motion, accessibility, responsive
states, loading/error/empty states, keyboard and pointer flows, Console errors, failed requests, and
consistency with root/Plan DESIGN sources. Use real click/fill/select/hover/type/press/scroll actions
for the primary flow; static screenshots do not prove interaction behavior.

Register each valid screenshot by its exact viewport and file:

\`\`\`bash
DESIGN_AUDIT_DIR="<audit-dir>" \\
DESIGN_AUDIT_SCREENSHOT_PHASE="<evidence|before|after>" \\
DESIGN_AUDIT_WIDTH="<viewport-width>" \\
DESIGN_AUDIT_HEIGHT="<viewport-height>" \\
DESIGN_AUDIT_SCREENSHOT="<png-inside-audit-dir>" \\
bun \${PARAX_ROOT}/bin/parax-design.ts audit add-screenshot
\`\`\`

Use \`evidence\` for ordinary report-only captures. Fix mode registers the original capture as
\`before\` and the verified corrected capture as \`after\`; phase plus viewport is the durable
identity, so both proofs may use the same width and height without overwriting each other.

In fix mode, confirm an issue from browser evidence before editing. Fix one issue, add or update the
smallest regression test when behavior can regress mechanically, rerun affected tests, reload the
real page, capture before/after proof at the same viewport, then commit only that issue. Roll back the
issue's source changes if tests or browser proof regress. Do not combine unrelated fixes in one commit.

A DESIGN.md change is a proposal until the user approves it through the shared Design System writer.
For existing canonical TODO items, annotate only exact proven IDs as fixed-pending-ship. For each new
deferred finding, show the canonical item and ask Add or Skip separately; never write a batch from
review judgment alone.

Write the final report inside the audit directory, then finalize through the artifact runtime:

\`\`\`bash
DESIGN_AUDIT_DIR="<audit-dir>" \\
DESIGN_AUDIT_REPORT="<staged-report.md>" \\
DESIGN_AUDIT_SUMMARY="<nonempty-summary>" \\
bun \${PARAX_ROOT}/bin/parax-design.ts audit finalize
\`\`\`

The report must link exact screenshots, findings, fixes, remaining decisions, score, and regression
results. After successful finalization, write exactly one full Design review ledger row. Use the
Plan-bound form only when this run was bound to that exact Plan:

\`\`\`bash
echo '{"type":"design-review","plan":"<basename>","ts":"<ISO-8601>","status":"<clean|issues_found>","mode":"<full|quick|deep|diff-aware|regression>","audit_id":"<stable-audit-id>","report_path":"<exact-report-path>","issues_found":N,"issues_fixed":N,"unresolved":N,"commit":"<short-sha>"}' | bun \${PARAX_ROOT}/bin/parax-review-log.ts write
\`\`\`

Without a Plan, use the branch-scoped form and omit \`plan\` entirely. Do not write \`plan:"none"\`:

\`\`\`bash
echo '{"type":"design-review","ts":"<ISO-8601>","status":"<clean|issues_found>","mode":"<full|quick|deep|diff-aware|regression>","audit_id":"<stable-audit-id>","report_path":"<exact-report-path>","issues_found":N,"issues_fixed":N,"unresolved":N,"commit":"<short-sha>"}' | bun \${PARAX_ROOT}/bin/parax-review-log.ts write
\`\`\`

Substitute every placeholder from the finalized audit and current repository state. \`status\` is
\`clean\` only when no unresolved Design finding remains; fixed findings still count in
\`issues_found\` and \`issues_fixed\`. The finalized audit metadata plus this distinct review-log row
are the dashboard handoff consumed by \`/review\` and \`/ship\`. Never relabel it as
\`plan-design-review\` or \`design-review-lite\`.`;
}
