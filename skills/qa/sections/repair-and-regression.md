<!-- AUTO-GENERATED from qa/sections/repair-and-regression.md.tmpl — do not edit directly -->
## Triage and repair

Use `${PARAX_ROOT}/skills/qa/references/issue-taxonomy.md`. Classify the observed impact: critical blocks a core flow, loses data or crashes the application; high breaks a major function with no workaround; medium leaves a noticeable problem with a workaround; low is a minor detail. Sort critical → high → medium → low within the agreed repair tier. Without a reproduced required FAIL from this open run, report the observed result without editing code, tests or Git. Defer out-of-tier, third-party, infrastructure and out-of-scope work with its reason. Before an eligible fix search Prior Learnings for the affected component. Keep the existing Fix now/Defer decision; ask only if undecided.

## Reproduced-failure Repair

Only a reproduced, required FAIL in the open owner=qa run may enter repair. If reproduction is unstable or
unconfirmed, keep the original FAIL and its evidence without editing source. For a reproduced issue, use
the existing Fix now or Defer decision; ask only if it is undecided. UNVERIFIED is not a reproduced defect.
If the Plan or CASE requirement is wrong, stop only the affected checks and return it to the planning
stage that owns it; QA never edits Plan or CASE.

When choosing the next fix, start with the most severe issue among those approved and ready to fix.
For Fix now, leave unrelated files and their staging alone. When resuming this fix, keep its authorized edits
and continue with the next unfinished step. If a target file has other uncommitted changes, follow the
decision for those changes or ask if none was made.
For `kind:"supersede"`, use
the matching receipt or current open run. If it already shows `terminal:false` for the exact reproduced FAIL,
do not resubmit the annotation. If it has not been submitted, or is confirmed unsaved, submit it with
`value.executionId` set to that FAIL. Use the returned open run: the selected FAIL now has `terminal:false`;
its status and evidence remain intact. Only if the outcome is uncertain and this repair needs to continue,
read the exact run and look up that `executionId` in its executions. If the change was not applied or remains
unconfirmed, pause RED and source edits for this issue. Other issues can proceed.
Account for every related failed execution, including confirmation, using its actual issue, repair,
regression, commit and exact retest evidence. If the available annotations do not express that proof, keep
the unresolved failures and explain the limitation; do not invent links or use another check's PASS.
Count the product issue once in the report. Never supersede a deferred failure. Load the shared write-time checklists
for the actual touched scope. Reuse an existing regression or acceptance proof that covers this issue and
run it to observe RED. If none fits, add the narrowest meaningful RED regression or acceptance proof and
observe its expected failure. Put any new automated regression test in a new file for this issue. Leave
existing tests and CI configuration unchanged. If a separate required execution records the expected RED for this issue,
use the same `supersede` procedure for its execution ID and link that ID in the issue's RED regression annotation.
Make the smallest production fix. Run GREEN, the exact failing boundary
and affected adjacent checks. For a page retest, compare the original screenshot with the retest screenshot from the same page state.
Save the retest screenshot with this execution's evidence without overwriting an image used by the sealed comparison.
If a required new formal comparison is blocked by the occupied path, record UNVERIFIED for that check; keep the earlier result.
Check for new console errors and record what changed in the report. Use the baseline's retry rule without replaying an uncertain business action.
If this fix introduces a regression, withdraw only this issue's changes. If committed, revert the exact issue
commit. In either case, rerun the original failing check and the check that exposed the regression against the restored code.
Record both results in the same run and mark the issue deferred. Keep the original failure and evidence.

If the exact retest is blocked after a code change, record UNVERIFIED with its reason. Keep the actual
change, original FAIL and evidence; do not mark the issue fixed. Write progress and evidence to the same
report.md as they become known.

For a verified fix, make one issue-owned commit containing the fix and its regression proof. Use the
whole-file example only when every change in the selected paths belongs to this fix and is approved for
this commit. Stage those files one at a time. Pass only the approved paths to the commit
(`git commit --only -m "fix(qa): <issue-id> — <summary>" -- <paths>`); leave unrelated staged changes intact.
If a file also contains changes that must stay out, do not stage or commit the whole file. Preserve the
working tree, index and retest evidence. If the approved changes cannot be committed separately, leave
this commit and its annotation pending and continue independent work.
Fix now creates no new TODO. For a deferred issue, reuse its Add or Skip decision. If neither has been chosen,
follow the existing TODO proposal flow. Use the stable source key from run ID plus issue ID. Record Skip in
the report without a TODO ID; for Add, use only the returned ID.

After all dispositions are settled, run the final selected set once under the original permissions if this run has a fix to verify.
If all issues were deferred without a code change, keep the original failures and evidence without rerunning the checks.
Do not replay successful prerequisite writes. Record a blocked required check as UNVERIFIED with its reason.
If the final check exposes a regression from the fix, apply the same withdrawal, retest and deferral rule.
Only when this final evidence confirms that the repair fully fixes an existing TODO, mark its exact ID
as pending Ship through `parax-todos.ts`. For a partial or uncertain fix, leave the existing TODO unchanged.

Once the disposition is settled, write the issue once with its actual execution ID and disposition. Use its
ID as `issueId` for applicable fix, RED/GREEN regression and TODO annotations. Use `kind:"commit"` with the
actual commit only after the issue-owned commit succeeds. A failed commit supplies no commit annotation.
Reuse an existing matching issue; keep the diagnostic for conflicting content without replacing its ID.

```bash
QA_RUN_DIR="$QA_RUN_DIR" bun "${PARAX_ROOT}/bin/parax-qa-run.ts" annotate < "$QA_ANNOTATION_INPUT"
```

Annotate returns the updated run; use it to update the original report. On error, keep confirmed saves, evidence and the diagnostic.
Only look up an uncertain save if further work depends on it:
- To verify an annotation, run `QA_RUN_DIR="$QA_RUN_DIR" bun "${PARAX_ROOT}/bin/parax-qa-run.ts" read` and match the submitted kind, target and values.
- To check whether a report update was saved or recover missing report text, read `$QA_RUN_DIR/report.md` directly.

Complete only confirmed missing, authorized writes. Never replay a repair to save its annotation. If the save remains uncertain or incomplete, pause only work that needs it and continue independent work.
If the run is cancelled, leave the outcome unconfirmed without a lookup. After a code fix recommend
`/parax:review`; QA never grants its own code clearance.

Reuse existing proof where it fits. For supplemental automation, read adjacent tests and trace the real input, action and expected result. Choose unit/integration for logic or console problems, request/response integration for forms and data, component tests for JS interactions, or page retest for pure CSS. Create only a new issue-specific test file using the project's next regression number; run that file by its exact test command. If the new file itself fails, correct it once and rerun; if still broken withdraw only that file and defer the supplemental test. Stop exploring a supplemental test after two minutes. Document trigger, action, expected outcome and why protection was skipped/deferred. Keep required RED/GREEN, exact retest and repair evidence. Do not alter existing tests or CI to get green.

After every fifth repair or any withdrawal, evaluate stopping from observed events: start at 0%; add 15% per withdrawal, 5% per fix touching more than three files, 1% per additional fix after the fifteenth, 10% if all remaining issues are low, and 20% if unrelated files were touched. Don't count test commits or the same event twice. Above 20%, pause and obtain a decision; stop at 50 fixes. This grants no permission to touch unrelated files. Keep unresolved issues and their results.

When a requirement, acceptance, engineering checklist, CASE or approved design is wrong, pause only affected work and hand the exact conflict to its producer. For Ship checklist changes, hand off the exact path and issue; wait for a separate explicit request for full Ship. After an authorized upstream revision consume its actual delivery, keep previous run evidence and recheck affected requirements, CASE, checklist and design.
