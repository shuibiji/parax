<!-- AUTO-GENERATED from plan/sections/plan-writing.md.tmpl — do not edit directly -->
## Phase 5: Formal Plan

Show the complete formal Plan exactly as it will be written: every section with confirmed content in its fixed
final position, with sections that have no content omitted entirely. This is the complete draft, not a summary.
Do not publish it yet.

Ask for one final decision through AskUserQuestion. After displaying the Plan, emit ONE AskUserQuestion in the same response:
`Complete Plan draft — Accept, Revise, or Restart? <parax-qid:plan-publication-approve>`

The confirmation is a tool call, not prose. Displaying the Plan without making the call does not complete Phase 5.
STOP after the AskUserQuestion call and wait for the user's response. Do not publish, end the workflow, or enter
Phase 6 while the decision is pending.

- **Accept (recommended):** freeze the displayed Plan content and publish it.
- **Revise:** apply the requested changes, show the complete draft again, and repeat this decision.
- **Restart:** discard the displayed draft and selected direction, then return to Phase 2: Requirement Clarification. Do not publish or enter Phase 6.

Only Accept advances to publication and Phase 6. A session that ends without Accept leaves formal Plan state unchanged.

Only after Accept, serialize the accepted complete Plan fields as one JSON string. In the same Bash call, assign
that exact string to `PLAN_JSON`, then run exactly:

```bash
printf '%s' "$PLAN_JSON" | bun ${PARAX_ROOT}/bin/parax-plan.ts publish
```

Do not write an intermediate semantic file. The command writes those exact values as the formal Plan. If
publication fails, stop and report the exact failure. Do not retry until the cause is resolved.

Publication succeeds only when the same call returns both `PLAN_PUBLISHED` and `PLAN_SNAPSHOT` after
strict readback. Retain that exact path as `PLAN_FILE` and use the returned snapshot; do not select another
Plan or reconstruct the snapshot from Markdown.

## Capture Decisions

After plan has published the accepted Plan and received its strict `PLAN_SNAPSHOT`, select only user-confirmed decisions that should constrain future Plans or sessions. Do not copy every Plan section, alternative, task, risk, draft choice, or review finding into the Decision Log. If nothing crosses that durability boundary, write nothing.

For each durable decision, serialize this JSON shape as one JSON string:

```json
{"decision":"...","rationale":"...","alternatives_considered":"...","scope":"repo","source":"skill","confidence":8}
```

Use `scope:"branch"` for a decision that applies only to the current branch, or `scope:"issue"` with an explicit `issue` value for an issue-only decision. In the same Bash call, assign the exact serialized string to `DECISION_JSON`, then run:

```bash
printf '%s' "$DECISION_JSON" | bun ${PARAX_ROOT}/bin/parax-decision.ts write
```

When an accepted decision replaces an active row, pass that row's exact id through `supersede` instead:

```bash
printf '%s' "$DECISION_JSON" | bun ${PARAX_ROOT}/bin/parax-decision.ts supersede "<target-id>"
```

Do not write an intermediate semantic file. A successful write returns the stored event as JSON. After all write attempts, or immediately when there is nothing durable to write, read the derived active snapshot:

```bash
bun ${PARAX_ROOT}/bin/parax-decision.ts read-active
```

If a write or supersede command fails, preserve its actual error and print exactly:

```text
Plan published successfully.
Decision Log write failed: <actual error>
```

Then continue to Handoff with the already published Plan. Do not claim the failed decision was saved or invalidate the Plan.

---

## Phase 6: Handoff

Return the canonical `PLAN_FILE` and `PLAN_SNAPSHOT`, then finish /plan. Recommend /autoplan as the next
step for the full planning review chain; do not start it automatically.
