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
`bun ${PARAX_ROOT}/bin/parax-plan.ts read-published "$PLAN_FILE"`. A parser failure blocks
writeback. Retain the object as `PLAN_SNAPSHOT`, set `PLAN_FILE` from its exact `planPath`, and ask a separate writeback question against that parsed Plan after approval.
A decline writes nothing and removes only any standalone mockup-body staging. An acceptance stages
the Approved Mockups body, then runs one complete staged Plan transaction:

```bash
: "${PLAN_FILE:?set PLAN_FILE from PLAN_SNAPSHOT.planPath}"
bun ${PARAX_ROOT}/bin/parax-plan.ts prepare-revision "$PLAN_FILE" || exit $?
bun ${PARAX_ROOT}/bin/parax-plan.ts replace-mockups \
  "$PLAN_TEMP" "<staged-approved-mockups.md>" "<approved-run-id>" || exit $?
bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP" || exit $?
bun ${PARAX_ROOT}/bin/parax-plan.ts publish-revision \
  "$PLAN_FILE" "$PLAN_TEMP" || exit $?
bun ${PARAX_ROOT}/bin/parax-plan.ts read-published "$PLAN_FILE" || exit $?
```

A parser or publication failure before replacement leaves the published Plan unchanged and preserves
staging for diagnosis. An identical successful rerun is a no-op.
This writeback does not create or replace Proposed DESIGN.md, does not materialize the configured
DESIGN artifact, and does not turn the standalone run into
plan-design-review evidence. Do not write the configured `TODOS.md` artifact or application source.
