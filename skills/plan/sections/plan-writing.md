<!-- AUTO-GENERATED from plan/sections/plan-writing.md.tmpl — do not edit directly -->
## Phase 5: Formal Plan

**Spec Review.** Before showing the first draft, dispatch an independent reviewer with fresh context.
Give it only the complete draft, with all populated sections in final order. Put the draft in the prompt;
a new Plan is not published before Accept. For each dimension below, request PASS or numbered issues
with their dimension, description and suggested fix, then an integer quality score from 1 to 10:

1. **Completeness** — are all requirements addressed, and are edge cases missing?
2. **Consistency** — do parts of the draft agree with each other?
3. **Clarity** — could an engineer implement this without asking questions?
4. **Scope** — does the draft go beyond the original problem?
5. **Feasibility** — can this be built with the stated approach, or is there hidden complexity?

Stop when no issues remain. Otherwise fix the draft and send the complete revised draft for another
review, for at most three rounds in total. If two consecutive rounds repeat an issue or the third round
still leaves issues, stop. List each unresolved issue in `reviewerConcerns` (`## Reviewer Concerns`,
after the base fields); use `null` when there are none. If the reviewer fails, times out or is unavailable,
say “Spec Review unavailable — the draft below is unreviewed.” and continue without inventing a result.

After the review, tell the user how many rounds ran, how many issues were found and fixed, and the quality
score; show the full reviewer output when the user asks for it. Keep these numbers for the statistic written
after publication. A Revise does not repeat Spec Review.

**Borrowed requirement clarification:** use the parent's candidate and statistics instructions from here.
Record any applicable Spec Review statistic against its exact Plan before the candidate decision. Show the
complete candidate; adoption updates only the parent's existing working revision. Return the latest strict
snapshot to that review. Do not use the new-Plan approval, publication or handoff below, or log the same
statistic after the parent's publication.

**New Plan (standalone or borrowed).** Show the complete formal Plan exactly as it will be written: every section with confirmed content in its fixed
final position, with sections that have no content omitted entirely. This is the complete draft, not a summary.
Do not publish it yet.

Ask for one final decision through AskUserQuestion. Follow the preamble's AskUserQuestion Format;
when the tool is available, actually call it in the same response as the displayed draft:
`Complete Plan draft — Accept, Revise, or Restart? <parax-qid:plan-publication-approve>`

Use that format's handling of preferences, unavailable tools and failed calls. While the decision is
pending, stop and wait. Do not publish, end the workflow or enter Phase 6.

- **Accept (recommended):** freeze the displayed Plan content and publish it.
- **Revise:** apply the requested changes, show the complete draft again, and repeat this decision.
- **Restart:** discard the draft and selected direction, then return to Phase 2: Requirement Clarification.
  Do not publish or enter Phase 6.

Without Accept, do not publish or run post-publication statistics or decision capture.

Only after Accept, serialize the accepted complete Plan fields as one JSON string: exactly `title`, the
fifteen Plan Fields and `reviewerConcerns` in a flat object. Omit `supersedes` and `restorePoint`.
In the same Bash call, assign that exact string to `PLAN_JSON`, then run:

```bash
printf '%s' "$PLAN_JSON" | bun "${PARAX_ROOT}/bin/parax-plan.ts" publish
```

Do not write an intermediate semantic file. Normal publication succeeds only when the same successful
call returns both `PLAN_PUBLISHED` and `PLAN_SNAPSHOT` after strict readback. Retain that exact path as
`PLAN_FILE` and use the returned snapshot; do not select another Plan or reconstruct it from Markdown.

**Publication recovery.** On failure, interruption, failed readback or incomplete output, keep the accepted
content, actual output, error and any known path. An atomic write can finish before its receipt arrives.
If the exact target path is known to belong to this attempt, run:

```bash
bun "${PARAX_ROOT}/bin/parax-plan.ts" read-published "<exact-plan-path>"
```

Compare the strict `planBase.title` and every semantic field with the accepted values. On a match use the
reader's `planPath` as `PLAN_FILE` and its full result as `PLAN_SNAPSHOT`. Report that recovery confirmed
publication; resume only unfinished steps. Do not replay confirmed records or blindly append statistics
with an unknown outcome. If path, ownership, content or strict readback is unconfirmed, report what is
known and stop. Do not claim success or absence, scan for the newest file, overwrite or delete a Plan.
Retry the same accepted input only with evidence that nothing was written and the cause has been resolved.

**Spec Review statistic.** When at least one review round returned a usable result, write one statistic after
publication is confirmed. Use Write to stage the closed metrics object as `SPEC_REVIEW_INPUT` under
`${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/`, supplying the actual values in this order:

```json
{"iterations":2,"issues_found":4,"issues_fixed":3,"remaining":1,"quality_score":8}
```

`iterations` is 1-3; `issues_found`, `issues_fixed`, and `remaining` are non-negative integers;
`quality_score` is an integer from 1 to 10. Then run:

```bash
bun "${PARAX_ROOT}/bin/parax-spec-review.ts" write plan "$PLAN_FILE" "$SPEC_REVIEW_INPUT" &&
  rm -f -- "$SPEC_REVIEW_INPUT"
```

TypeScript generates `skill`, `ts`, and the Plan basename. On writer failure, keep the input and report
the actual error. If only cleanup fails, keep the writer's receipt and report the cleanup error separately.
Continue with the published Plan in either case. A session that ends without Accept writes no statistic.

## Capture Decisions

After plan has published the accepted Plan and received its strict snapshot (`PLAN_SNAPSHOT`), select the decisions that should constrain future Plans or sessions: those the user confirmed and those you made within the authority the user gave you. When the question rules already recorded the same decision in full, reuse that record and its id instead of writing it again. Do not copy every Plan section, alternative, task, risk, draft choice, or review finding into the Decision Log. If nothing crosses that durability boundary, write nothing.

For each durable decision, send one JSON object to the writer on stdin. Set `source` to `user` for a decision the user confirmed or `agent` for one you made within the authority the user gave you. Use these fields:

```json
{"decision":"...","rationale":"...","alternatives_considered":"...","scope":"repo","source":"<user|agent>","confidence":8}
```

Use `scope:"branch"` for a decision that applies only to the current branch, or `scope:"issue"` with an explicit `issue` value for an issue-only decision. In the same Bash call, assign the exact serialized string to `DECISION_JSON`, then run:

```bash
printf '%s' "$DECISION_JSON" | bun "${PARAX_ROOT}/bin/parax-decision.ts" write
```

When a decision replaces an active row, pass that row's exact id through `supersede` instead:

```bash
printf '%s' "$DECISION_JSON" | bun "${PARAX_ROOT}/bin/parax-decision.ts" supersede "<target-id>"
```

A successful write or replacement returns the saved event and its id. If the outcome is unclear, do not automatically write again or use an older entry with the same text as confirmation.

If a write or supersede command fails, preserve its actual error and print exactly:

```text
Plan published successfully.
Decision Log write failed: <actual error>
```

Continue with any remaining decisions. After all write attempts, or immediately when there is nothing durable to write, read the active snapshot:

```bash
bun "${PARAX_ROOT}/bin/parax-decision.ts" read-active
```

Report any diagnostics on stderr, even when the read succeeds. On success, use the JSON array to check the relevant records; the snapshot includes active decisions from across the project. If the command fails or stdout is not a JSON array, explain why the snapshot could not be read. A readback error does not undo a confirmed write.

Keep the published Plan. For a standalone Plan, continue to Handoff. If another workflow called Plan, finish the applicable post-publication steps and return the published Plan path and snapshot to the caller.

---

## Phase 6: Handoff

Return the canonical `PLAN_FILE` and `PLAN_SNAPSHOT`. When a parent requested a new Plan, skip this
handoff, finish the applicable self-check and learning capture, and return those exact values to it.

For a standalone `spawned` session, recommend `/parax:autoplan` in one line without asking or launching.
For a standalone interactive session, use one AskUserQuestion with these options:

- A) Run `/parax:autoplan` now (recommended): Plan Review, Plan Design Review for UI changes,
  Plan Case Review, then Plan Eng Review.
- B) Run `/parax:plan-eng-review` now.
- C) Run `/parax:plan-review` now.
- D) Not now.

For A, B or C, invoke the selected Skill through the current host, or load and execute its full generated
instructions: `${PARAX_ROOT}/skills/autoplan/SKILL.md`, `${PARAX_ROOT}/skills/plan-eng-review/SKILL.md`
or `${PARAX_ROOT}/skills/plan-review/SKILL.md`, respectively. Pass the exact `PLAN_FILE` and full
`PLAN_SNAPSHOT` from this publication. For D, finish without starting another Skill.

**Manual review order.** Recommend Plan Review for a requirement, user-visible scope or direction change;
the user may skip it. Recommend full Plan Design Review for UI work. Without UI work, recommend only a
reference update if the new scope affects approved mockups; otherwise skip design. Offer Plan Case Review
unless an applicable result or explicit choice already settles it. It produces BDD cases, not executed
tests. For engineering review, `skip_eng_review=true` omits the recommendation. When this manual
handoff first needs the setting, reuse this run's result if available; otherwise run this block once:

```bash
if SKIP_ENG_REVIEW=$(bun "${PARAX_ROOT}/bin/parax-config.ts" get skip_eng_review); then
  if [ "$SKIP_ENG_REVIEW" = false ]; then
    printf '%s\n' 'Strongly recommend engineering review last; the user may defer it.'
  fi
fi
```

Recommend Engineering only for a fresh or retained `false`. On a read error, report the original stderr and omit only
this recommendation. Keep the published `PLAN_FILE`, full `PLAN_SNAPSHOT`, other applicable choices
and the option to request Engineering directly. Reuse this outcome for the rest of this handoff.
This order is advice, not a prerequisite for standalone reviews. Each review uses the current Plan and
its own required inputs. Engineering reads and validates any existing CASE and its full mockup links
before deciding what applies. A read or validation error stops the dependent analysis; if both file and
reference are absent, it proceeds without CASE.

After a material change, reflect the confirmed scope in the Plan first. Recommend the owning reviews
for affected mockup references and the same CASE; reassess earlier engineering conclusions and the QA
checklist against the current Plan. Respect a deferral and the engineering recommendation already determined for this run. Do not restore cancelled
scope from old artifacts, delete history, or automatically rerun a review.
