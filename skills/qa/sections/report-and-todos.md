<!-- AUTO-GENERATED from qa/sections/report-and-todos.md.tmpl — do not edit directly -->
## Final QA, report and TODOs

**Final QA.** Only when this run has a fix still awaiting final verification, run the selected final set once under the original permissions. Reuse the repair step's results if already done. A regression follows the same issue-specific withdrawal and two boundary retests. With no code change keep the actual initial executions.

**Report.** Update the same working draft `$QA_RUN_DIR/report.md` with the eight sections in `${PARAX_ROOT}/skills/qa/templates/qa-report-template.md`. Keep time, pages, screenshots, framework, top three issues, console observations and initial/final category scores where applicable. Report critical/high/medium/low counts and total, verified/best-effort/reverted fix counts and deferred issue count, including zeroes. Compare any selected finalized baseline only now; set out fixed/new/persistent/unverified issues and warn with both scores for a comparable decline. Keep current results on an incomparable or unreadable baseline. Map every Then to actual assertions, separate Browser and project command outcomes and give an accurate one-line PR summary without creating a PR.

**TODOs.** Apply the review policy with the preparation check, existing decisions and successful receipts. Reuse completed repair dispositions. Fix now creates no TODO. Only a fully verified existing item can be annotated pending Ship; for a deferred item use Add or Skip when registration is allowed. If the policy skips deferred registration, retain the finding without asking. Record the actual ID, Skip or pending action. Don't complete a TODO or directly edit the file.

For cross-reference, if preparation already ran an applicable `check` for this project, reuse its exit status, diagnostic, and any output even if it returned no JSON. Otherwise run:

```bash
bun "${PARAX_ROOT}/bin/parax-todos.ts" check
```

Treat exit `0` as the only canonical state and consume the returned `content`, `open`, and `completed` fields. Do not read the returned `target` or root `TODOS.md` directly. Exit `3` with `status: "missing"` is the fixed optional no-data state: skip optional context silently. Any other exit or malformed response: report the diagnostic and skip work that needs those records. Only Ship can reorganize an invalid file from its returned text. Completed records are history, not current work.

When the check returns a canonical snapshot, cross-reference its `open` records against the files and evidence under review. Report related items here.

At the caller's TODO disposition step, use the one-item Add/Skip flow below only if the applicable `check` returned a canonical snapshot (exit `0`) or confirmed `status: "missing"` (exit `3`). For any other result, retain the diagnostic and existing decisions, report the deferred findings, and continue the review without asking Add/Skip or calling `add` for them.

Handle proposed backlog work one item at a time. An item the user already decided during this run is not asked again. For the same proposal and input, reuse any successful `add` receipt from this run (including `false/completed`) without writing again. For an undecided item, explain the work, why it is worth tracking, and any known cost or dependency that affects the choice. Then ask once for Add or Skip. Skip writes nothing.

After an explicit Add decision, prepare one temporary JSON file using the fields specified in `${PARAX_ROOT}/docs/TODOS-format.md`. Do not stage formal Markdown. Use a stable `sourceKey` derived from the producing Skill, selected Plan or run identity, and finding identity. Use the host's file editor for the temporary JSON; assign its quoted absolute path to `TODO_INPUT` on a separate line before running the write command in the same shell call.

```bash
bun "${PARAX_ROOT}/bin/parax-todos.ts" add "$TODO_INPUT"
```

Report the returned ID using `changed` and `state`: `true/open` means the open item was created or updated; `false/open` means it was already open and unchanged. For `false/completed`, keep the Add decision and report the historical ID: this deferral was not recorded as open. Changed content for a completed identity is rejected. Do not hand-edit the formal file or invent another TODO format. This path never completes an item.

Keep the input, original diagnostic, decisions, and confirmed receipts when a TODO write fails. If the command was rejected before writing (for example, an invalid input path or JSON), report the failed attempt without another check and follow the caller's failure rule.

If the write result is unclear and a dependent step or retry needs it, pass `check` as the only argument to the same `parax-todos.ts` used for the write. Compare the intended state with the canonical result: use the known item ID and its intended fields for a single item, or the intended document for init or reorganize. For add, structured `open` and `completed` items omit `sourceKey`, though `content` may include an encoded `parax-todo-source` comment; matching text alone does not identify this finding's item. A missing file or an identifiable target lacking the intended change means the change is not present now. If the state is confirmed, use it without replaying the write. If identity, content, or the read is inconclusive, report the result as unknown and pause only what depends on it. Keep other successes and do not retry automatically.

At that same step, when the current change demonstrably fixes an existing open item, use its exact returned `id`. If this run already has a successful `annotate-fixed` receipt for the same ID, Skill, branch, and UTC date, report that receipt without writing again. Otherwise, follow the `annotate-fixed` input in `${PARAX_ROOT}/docs/TODOS-format.md` with the current Skill, branch, and UTC date. Use the host's file editor for the temporary JSON; assign its quoted absolute path to `TODO_INPUT` on a separate line before running the write command in the same shell call.

```bash
bun "${PARAX_ROOT}/bin/parax-todos.ts" annotate-fixed "$TODO_INPUT"
```

If `annotate-fixed` fails or returns no receipt, follow the write failure rules above. On success, report the returned ID: `changed: true, state: open` records a new annotation value; `false/open` means the same annotation was already present; `false/completed` means no annotation was made because the item is already complete. A pending-ship annotation leaves the item open. Only Ship moves an item to `## Completed`. If the fix is uncertain or partial, leave the item open. Do not add or change its `Fixed` annotation.

**Seal and hand off.** Once required updates are saved, finalize the same report with the Shared QA Baseline command; require the exact run ID, finalized state and matching 0/PASS, 2/FAIL or 3/UNVERIFIED. On an uncertain result, read the exact run only if further work needs its state; continue from the first unfinished operation. Never replace the original report. Restore only this run's exact stash as decided **after** confirmed sealing and before currentness. On failure, interruption or cancellation handle any created stash using the original decision even if still open: restore when permitted, preserve on an explicit hold, ask when undecided. On conflict leave the state and stash intact, without reset/clean. A restricted restoration stays pending until writable.

Check the actual checkout after restoration or conflict; pass `QA_TARGET_REVISION` when current deployment evidence is available. Reuse a still-applicable result, but account for newly supplied revision or changed inputs/checkout. Run `QA_RUN_DIR="$QA_RUN_DIR" bun "${PARAX_ROOT}/bin/parax-qa-run.ts" check-current` when needed. Both 0/current=true and 3/current=false are usable. Preserve false and its reasons; a command error or unusable reply pauses only the dependent Ledger write. State exactly what was verified; do not claim an unknown remote revision.

Write one row for this run with `parax-review-log.ts write` after a valid currentness result. Derive `unverified` from required terminal UNVERIFIED executions; map PASS/FAIL/UNVERIFIED to clean/issues/unverified. Include the selected basename only when there is a Plan; omit the whole pair otherwise.

```bash
printf '%s\n' "$QA_LEDGER_INPUT" | bun "${PARAX_ROOT}/bin/parax-review-log.ts" write
```

The input has `"type":"qa"`, `"owner":"qa"`, `"run_id"`, `"qa_result"`, `"status"`, `"unverified"`, `"current"`, and optional `"plan"`. Use the writer's strict readback and reuse an already confirmed row. Only if the save is uncertain and needed, use `bun "${PARAX_ROOT}/bin/parax-review-log.ts" read --branch` with the original branch and match the actual run, commit, Plan and fields before completing a missing write. Keep independent handoff and actual results if a Ledger or learning save fails. QA does not read or write Ship's project-test evidence ledger and does not upgrade its own result to code clearance.
