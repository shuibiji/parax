<!-- AUTO-GENERATED from qa/sections/repair-and-regression.md.tmpl — do not edit directly -->
## Repair only reproduced failures

List the exact FAIL records. If none exist, do not edit code, tests, TODOs, or Git state. UNVERIFIED remains
unavailable evidence, not permission to fix a guessed defect.

For each selected Fix now item, preserve the failure record, confirm the target files have no pre-existing
changes, load checklists for the touched scope, and write the smallest meaningful regression. Run it and
observe RED before production edits. Apply the smallest fix, run GREEN, then rerun the original boundary,
adjacent affected boundaries, and the final selected set. A regression in any of those checks blocks the fix.

Annotate the run with the issue, changed files, RED/GREEN command records, and final commit identity. Stage
only issue-owned files one at a time. Do not stage unrelated dirty files. One issue receives one bisectable
commit containing both proof and fix. Continue to the next issue only after the current one has deterministic
proof or has been explicitly deferred.
