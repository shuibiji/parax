<!-- AUTO-GENERATED from design-shotgun/sections/feedback-and-approval.md.tmpl — do not edit directly -->
## Feedback, approval, taste, and optional Plan writeback

Read the final submitted board feedback only through the shared `feedback submitted` command for the
exact run. Verify its typed run ID, revision, labels, ratings, comments, preferred variant, and
summary. Conflicting or stale feedback is not approval.

Show the exact preferred imported variant and a structured taste evidence draft. Include all four
dimensions: fonts, colors, layouts, and aesthetics. Record only values the user explicitly approves
or rejects. Non-selection is not rejection. Confirm that evidence, then call the shared approval
command with `DESIGN_TASTE_EVIDENCE`. The command validates evidence before `approved.json`, binds it
to the approved `shotgun` run, and makes identical reruns a no-op.

Re-read the stored approval through `parax-design.ts approval read`, then read `taste show`. Report the
run ID, image path, direction, taste changes, and any retained opposite-signal conflict.

If an exact Plan was supplied as optional context, first run
`bun ${PARAX_ROOT}/bin/parax-plan-artifact.ts snapshot-durable "$PLAN_FILE"`. A parser failure blocks
writeback. Retain the object as `PLAN_SNAPSHOT`, set `PLAN_FILE` and `PLAN_SHA256` from its exact
`planPath` and `sha256`, and ask a separate writeback question against that parsed Plan after approval.
A decline writes nothing and removes only any standalone mockup-body staging. An acceptance stages
the Approved Mockups body, then runs one baseline-protected complete Plan transaction:

```bash
: "${PLAN_FILE:?set PLAN_FILE from PLAN_SNAPSHOT.planPath}"
: "${PLAN_SHA256:?set PLAN_SHA256 from PLAN_SNAPSHOT.sha256}"
bun ${PARAX_ROOT}/bin/parax-plan-artifact.ts revision-prepare "$PLAN_FILE" "$PLAN_SHA256" || exit $?
bun ${PARAX_ROOT}/bin/parax-plan-artifact.ts mockups-replace-staged \
  "$PLAN_TEMP" "<staged-approved-mockups.md>" "<approved-run-id>" || exit $?
bun ${PARAX_ROOT}/bin/parax-plan-artifact.ts check "$PLAN_TEMP" || exit $?
bun ${PARAX_ROOT}/bin/parax-plan-artifact.ts plan-replace \
  "$PLAN_FILE" "$PLAN_TEMP" "$PLAN_BASE" || exit $?
bun ${PARAX_ROOT}/bin/parax-plan-artifact.ts check-durable "$PLAN_FILE" || exit $?
```

A stale selection or publication leaves the durable Plan unchanged and preserves staging for
diagnosis; never force the approved row onto a newer Plan. An identical successful rerun is a no-op.
This writeback does not create or replace Proposed DESIGN.md, does not materialize the configured
DESIGN artifact, and does not turn the standalone run into
plan-design-review evidence. Do not write the configured `TODOS.md` artifact or application source.
