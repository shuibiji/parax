<!-- AUTO-GENERATED from design-shotgun/sections/feedback-and-approval.md.tmpl — do not edit directly -->
## Feedback, approval, taste, and optional Plan writeback

Read the final submitted board feedback from the exact run. Verify its run ID, revision, labels,
ratings, comments, preferred variant, and summary. Conflicting or stale feedback is not approval.

Show the exact preferred imported variant and a structured taste evidence draft. Include all four
dimensions: fonts, colors, layouts, and aesthetics. Record only values the user explicitly approves
or rejects. Non-selection is not rejection. Confirm that evidence, then call the shared approval
command with `DESIGN_TASTE_EVIDENCE`. The command validates evidence before `approved.json`, binds it
to the approved `shotgun` run, and makes identical reruns a no-op.

Re-read the stored approval and `taste show` output. Report the run ID, image path, direction, taste
changes, and any retained opposite-signal conflict.

If an exact Plan was supplied as optional context, ask a separate writeback question after approval.
A decline writes nothing. An acceptance stages the Approved Mockups body and runs:

```bash
bun ${PARAX_ROOT}/bin/parax-plan-artifact.ts mockups-replace \
  "$PLAN_FILE" "<staged-approved-mockups.md>" "<approved-run-id>"
```

Validate the Plan afterward. This writeback does not create or replace Proposed DESIGN.md, does not
materialize the configured DESIGN artifact, and does not turn the standalone run into
plan-design-review evidence. Do not write the configured `TODOS.md` artifact or application source.
