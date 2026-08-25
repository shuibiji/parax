<!-- AUTO-GENERATED from qa-only/sections/execute-and-report.md.tmpl — do not edit directly -->
## Execute, guard, and finalize

Run every selected boundary through the shared typed record command. Preserve every assertion, exit,
unavailable reason, and evidence reference. Never edit source or tests, stage, commit, push, open or update
a change request, write or annotate TODOS.md, or perform an unapproved state-changing target action.

Use `${PARAX_ROOT}/skills/qa/templates/qa-report-template.md` and
`${PARAX_ROOT}/skills/qa/references/issue-taxonomy.md`. Render the report only from machine records. Do not
add a repair proposal as if it were an executed fix. Findings identify reproducible behavior and evidence;
source inspection is explanatory context only.

Capture the ending checkout and finalize through the shared command. A mismatch in HEAD, refs, local Git
config, index, tracked bytes, or pre-existing untracked bytes leaves the run open. Do not reset, clean,
stash, or overwrite the difference. Report exact changed dimensions and wait for the user to resolve them.
On successful finalization, run `check-current` and report its exact result.

Write one discoverable ledger row only after successful finalization and currentness checking. With a selected
Plan include its basename; without a Plan omit the `plan` field entirely:

```bash
echo '{"type":"qa","plan":"<selected-plan-basename-only-when-present>","ts":"<ISO-8601>","status":"<clean|issues|unverified>","owner":"qa-only","run_id":"<exact-run-id>","qa_result":"<PASS|FAIL|UNVERIFIED>","unverified":N,"current":<true|false>,"commit":"<40-char-commit>"}' | bun ${PARAX_ROOT}/bin/parax-review-log.ts write
```

Substitute fields from executable output. Map PASS to `status:"clean"`, FAIL to `status:"issues"`, and
UNVERIFIED to `status:"unverified"`. Remove the whole `plan` pair in standalone mode. Read the ledger
back and confirm that exact run ID is present. A ledger failure does not erase the finalized run; retry only
the missing ledger write.
