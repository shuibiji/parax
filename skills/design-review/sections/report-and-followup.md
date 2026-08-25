<!-- AUTO-GENERATED from design-review/sections/report-and-followup.md.tmpl — do not edit directly -->
## Report, proposals, TODO decisions, and ledger handoff

Write a report with:

- target, scope, mode, baseline/final commits, and exact comparison identities;
- per-target CASE scenario, approved run/revision/hash, viewport, current screenshot, and executable
  `PASS | FAIL | UNVERIFIED | not_applicable` result;
- First Impression, Design System Extraction, Page-by-Page Visual Audit, Interaction Flow,
  Cross-Page Consistency, and Regression results;
- per-finding severity, confidence, page/state/viewport, evidence paths, impact, and disposition;
- before/after proof, source files, tests, and commit for each fix;
- score and explicit not-run dimensions;
- remaining visual judgments and recommended next action.

If the running product proves the Design System should change, stage a complete canonical proposal and
show the exact root/Plan diff. Apply it only after separate user approval and a qualifying approved run
through the shared writer. Otherwise keep it as a report proposal.

For each new deferred finding, show one complete canonical TODO item and ask Add or Skip. Add uses the
shared writer with a stable source key containing the Design audit ID and finding identity. Skip writes
nothing. Never batch several findings into one approval.

Register every screenshot. When approved targets exist, finalize `visual-comparisons.json` first and
retain its 0/2/3 exit as PASS/FAIL/UNVERIFIED; a non-PASS result remains evidence but cannot become a
clean claim. Then finalize the report through `parax-design.ts audit finalize`. Re-read both finalized
artifacts and fail closed if a required comparison, screenshot, or report is missing.

Write a review-log row with `type:"design-review"`, optional exact Plan basename, audit ID, report
path, status, issue/fix/unresolved counts, commit, and timestamp. This row is distinct from
`plan-design-review` and `design-review-lite`. Re-read the ledger and show the dashboard pointer.
Only Ship completes TODO items; this workflow never moves an item to Completed.
