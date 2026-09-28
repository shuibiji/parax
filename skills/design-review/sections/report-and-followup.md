<!-- AUTO-GENERATED from design-review/sections/report-and-followup.md.tmpl — do not edit directly -->
## Report, proposals, and existing TODOs

Complete the report from this run's actual Scope, browser observations, first impression,
inferred design system, interaction flows, cross-page checks, each finding, Quick Wins and
applicable regression comparison. Every finding records its actual evidence and disposition;
add real before/after paths, modified files and commit only when there was an actual fix.
After the final browser audit, write final scores only if assessed; do not copy baseline as a
pretend final score. For report-only, mark unfixed findings deferred with their reasons and
leave final scores unassessed. Report modes and skipped coverage accurately.

If a DESIGN.md change was accepted at Phase 2, use the existing system renderer to show the
complete proposed document and exact diff before separate document confirmation, then write
only that confirmed input and strictly check the complete content. Otherwise retain it as
a report proposal; do not change the canonical system by default.

Finalize with `parax-design.ts audit report-finalize` after every finding has its actual
outcome. This derives Summary and PR Summary and writes the project index. Strictly run
`parax-design.ts audit report-read` and verify the index points to that same complete report.
A missing or invalid report/screenshot prevents success. Do not write the old complete
Review JSONL summary.

Only after the report and index are read back, inspect the root TODOS.md if it already exists.
Add new deferred findings in its existing item format with actual impact, category, page and
problem. Mark an old item Fixed only after reading its actual title/description and confirming
the fix; report path or FINDING-NNN alone is not matching proof. Read the updated file back.
Do not create a missing TODO file, use an old per-item Add/Skip/sourceKey operation, or
claim this Review completes items reserved for later work. Report the report path, index,
actual checks, TODO changes and anything not run.

Restore only the stash created with the user's authorization for this invocation. Report a
restore conflict without overwriting their changes or touching any other stash. If no stash
was created, there is nothing to restore.
