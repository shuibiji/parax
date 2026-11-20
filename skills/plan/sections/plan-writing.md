<!-- AUTO-GENERATED from plan/sections/plan-writing.md.tmpl — do not edit directly -->
## Phase 5: Formal Plan

**Spec Review.** Every time you enter Phase 5, run this review before showing the draft for the first time.
Use the Agent tool to dispatch one fresh Claude subagent. It cannot see this discussion, only the complete
draft: every section with confirmed content, assembled exactly as it will be written. Nothing is written
before Accept, so put the draft body directly in the prompt. Ask the reviewer to check five dimensions,
report PASS or list specific issues with suggested fixes for each, and end with a quality score from 1 to 10:

1. **Completeness** — are all requirements addressed, and are edge cases missing?
2. **Consistency** — do parts of the draft agree with each other?
3. **Clarity** — could an engineer implement this without asking questions?
4. **Scope** — does the draft go beyond the original problem?
5. **Feasibility** — can this be built with the stated approach, or is there hidden complexity?

When the reviewer reports issues, fix the draft and dispatch a fresh reviewer again, for at most three rounds
in total. If two consecutive rounds report the same issues, stop and move the remaining issues into the
draft's `openQuestions`, marking each one as coming from Spec Review. When the subagent fails, times out, or
is unavailable, including on a host without a fresh Claude subagent, skip the review and tell the user:
"Spec Review unavailable — the draft below is unreviewed."

After the review, tell the user how many rounds ran, how many issues were found and fixed, and the quality
score; show the full reviewer output when the user asks for it. Keep these numbers for the statistic written
after publication. A Revise does not repeat Spec Review.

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
- **Restart:** discard the displayed draft and selected direction, then return to Phase 2.5: Related Plan Discovery and continue into Phase 2: Requirement Clarification. Do not publish or enter Phase 6.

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

**Spec Review statistic.** When at least one review round returned a usable result, write one statistic after
publication succeeds. Stage the closed metrics object with the Write tool in the ParaX temporary directory,
supplying only these fields in this order:

```json
{"iterations":2,"issues_found":4,"issues_fixed":3,"remaining":1,"quality_score":8}
```

`iterations` is 1-3; `issues_found`, `issues_fixed`, and `remaining` are non-negative integers;
`quality_score` is 1-10. Then run:

```bash
: "${SPEC_REVIEW_INPUT:?set SPEC_REVIEW_INPUT to the staged JSON path}"
if SPEC_REVIEW_RESULT=$(bun ${PARAX_ROOT}/bin/parax-spec-review.ts write plan \
  "$PLAN_FILE" "$SPEC_REVIEW_INPUT" 2>&1); then
  printf '%s\n' "$SPEC_REVIEW_RESULT"
  rm -f -- "$SPEC_REVIEW_INPUT"
else
  printf 'Spec Review metrics unavailable: %s\n' "$SPEC_REVIEW_RESULT" >&2
fi
```

TypeScript generates `skill`, `ts`, and the Plan basename. The statistic is best-effort: a failure reports the
actual error and does not affect the published Plan. A session that ends without Accept writes no statistic.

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

Return the canonical `PLAN_FILE` and `PLAN_SNAPSHOT`, then finish /plan. Recommend /autoplan as the next
step for the full planning review chain; do not start it automatically.
