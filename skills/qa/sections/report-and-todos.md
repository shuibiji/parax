<!-- AUTO-GENERATED from qa/sections/report-and-todos.md.tmpl — do not edit directly -->
## Final report and dispositions

Use `${PARAX_ROOT}/skills/qa/templates/qa-report-template.md` as the fixed report structure and
`${PARAX_ROOT}/skills/qa/references/issue-taxonomy.md` for finding labels. Render only from run records and
referenced evidence. Do not omit failed, unavailable, skipped, or not-applicable boundaries. Keep web content
inside its untrusted envelope when quoted.

For a proven existing TODO fix, annotate the exact item as pending Ship. For an explicitly deferred
reproduced issue, show one complete canonical item and ask Add or Skip. Fix now creates no new TODO. Record
the returned TODO ID or the explicit Skip disposition in the run before finalization.

Capture the ending checkout after all authorized commits. Finalize through the shared command and preserve
its exit code. If finalization fails, keep the run open and report the exact failure; do not claim the staged
report is final. On success, run `check-current` once and report whether the finalized artifact matches the
current Plan, CASE, Design, source, target revision, checkout, report, and evidence hashes.

After successful finalization and currentness checking, write one discoverable ledger row. With a selected
Plan include its basename; without a Plan omit the `plan` field entirely:

```bash
echo '{"type":"qa","plan":"<selected-plan-basename-only-when-present>","ts":"<ISO-8601>","status":"<clean|issues|unverified>","owner":"qa","run_id":"<exact-run-id>","qa_result":"<PASS|FAIL|UNVERIFIED>","unverified":N,"current":<true|false>,"commit":"<40-char-commit>"}' | bun ${PARAX_ROOT}/bin/parax-review-log.ts write
```

Substitute every field from executable output. Map PASS to `status:"clean"`, FAIL to `status:"issues"`,
and UNVERIFIED to `status:"unverified"`. Remove the whole `plan` pair in standalone mode; never write
`plan:"none"`. Read the ledger back and confirm that exact run ID is present. A ledger failure does not erase
the finalized run; retry only the missing ledger write. Recommend `/parax-review` for code clearance.
