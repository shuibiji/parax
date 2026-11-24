<!-- AUTO-GENERATED from plan-design-review/sections/review-sections.md.tmpl — do not edit directly -->
## Phase 4: Technical Design Review

Run all seven passes after the visual choices and optional checks finish. For every pass, rate the
current Plan's design completeness 0–10, explain the score for this requirement, and say what 10/10
requires. Resolve each finding separately, complete any applicable TODO decision inside that finding,
write accepted changes to the same `PLAN_TEMP`, strictly read the complete revision, and rerate.
Repeat until the pass reaches 10 or the user explicitly accepts its current result and continues.

Assess completeness within the current requirement's confirmed scope. Do not invent business
scenarios or add goals and mechanisms outside that scope to justify a 10/10 score. Ground each
finding in a missing or conflicting design decision for that scope. Keep checking its weak-network behavior and
all five interaction states. If the existing requirements expose a business conflict, report the
evidence and impact and wait for the user; do not resolve it by inventing requirements.

Before reporting a finding or asking a question, check it against the complete current Plan and
repository evidence. A hypothetical implementation that violates an existing requirement does not
establish a missing decision. For an ambiguity, identify materially different user outcomes that
both satisfy the existing requirements. If those requirements already settle the outcome, cite them
and continue without a question.

On a new review, rerate all seven passes. A current score of 8 or higher permits a quick check against
the current Plan, repository, and visual evidence. Below 8, perform the full pass. A quick check still
reports this round's evidence and score; any new issue uses the full finding flow. For zero findings,
name the actual screens, states, production files, and Plan fields examined before reporting no issue.

### Anti-shortcut clause

**The `## PARAX REVIEW REPORT` is the OUTPUT of the interactive review, not a substitute
for it.** Do not dump findings into a plan write instead of handling them.
If a non-trivial finding still needs a decision, follow the shared question flow
before the verdict: use AskUserQuestion or its existing unavailable-tool and failure exits.
Reuse an existing applicable decision instead of asking again. Zero findings require no question.
If you find yourself wanting to write the `## PARAX REVIEW REPORT` while a non-trivial finding
still needs a decision, stop and follow that flow; a pending answer is not approval.

### Finding Decisions and Immediate Plan Updates

Number findings in discovery order. Use one AskUserQuestion per finding with A/B/C options in the
shared format. Show the exact Plan field or production-file evidence; what the user sees, loses,
waits for, or cannot recover from; the recommended correction and its named Design Principle; each
option's cost to specify now; and the risk of deferring it. Offer two or three viable options:

- **Apply to this Plan**: merge the accepted decision into the latest complete affected sections.
- **Defer**: put decisions still required before implementation into `openQuestions`. For work outside
  the current Plan, finish the separate TODO question below before continuing the pass.
- **Keep current behavior**: retain that behavior and record the accepted result and rationale in the
  appropriate Plan fields, including any accepted residual risk.

STOP until the finding is answered. Even an obvious correction requires the user's decision. Scores,
image checks, and independent-model judgments are evidence, not approval. Board waits and feedback
summary confirmations are process gates, not findings or counted design decisions.

For each proposed work item outside the current Plan, use a separate AskUserQuestion immediately.
Explain `What`, `Why`, `Pros`, `Cons`, `Context`, `Effort`, `Priority`, and `Depends on / blocked by`.
Offer **Add to TODOS.md**, **Skip**, and **Build in the current Plan**. Retain both this decision and
the original finding decision. Add records the accepted proposal for writing after Plan and task
publication; Skip writes nothing. Build merges the accepted requirements into this same revision,
strictly reads them, and runs the existing checks and rerating before ending this pass. Include its
implementation work in the final phase tasks. Do not implement application code here or ask answered
TODO questions again after the seven passes or post-pass.

Read the latest `PLAN_SNAPSHOT` before each accepted change. Supply only fields that actually change,
but supply each field's complete merged body, preserving all still-valid content. Use the existing
Plan base fields, not new top-level Plan nodes:

| Review output | Plan field |
|---|---|
| Not in scope | `nonGoals` |
| What already exists | `approachesConsidered` and `recommendedApproach` |
| Information hierarchy and navigation | `recommendedApproach` |
| Interaction states | `recommendedApproach` |
| User journey and emotional arc | `recommendedApproach` |
| Design-system reuse | `recommendedApproach` |
| Responsive and accessibility requirements | `recommendedApproach` and `constraints` |
| Accepted residual risk | `risksAndDrawbacks` |
| Unresolved design decisions | `openQuestions` |
| Measurable design acceptance | `successCriteria` |

`Not in scope` contains only user-confirmed exclusions with a one-sentence reason; an unanswered
pre-implementation decision remains in Open Questions. `What already exists` names the reusable
`DESIGN.md`, patterns, and components and explains how this Plan uses them. Preserve valid prior
`nonGoals` and existing constraints. The `update-base` input puts each changed field directly at the
top level, without the reader's `planBase` or `sections` wrappers. For example, when these two fields
change:

```json
{
  "recommendedApproach": "<complete merged Recommended Approach body>",
  "successCriteria": "<complete merged Success Criteria body>"
}
```

Use the actual complete merged bodies for this decision, not the example placeholders. Serialize
the closed update in the same Bash call:

```bash
PLAN_BASE_UPDATE='<exact closed JSON object with changed fields and their complete bodies>'
printf '%s' "$PLAN_BASE_UPDATE" |
  bun ${PARAX_ROOT}/bin/parax-plan.ts update-base "$PLAN_TEMP" || exit $?
PLAN_SNAPSHOT=$(bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP") || exit $?
printf '%s\n' "$PLAN_SNAPSHOT"
```

The writer requires at least one changed, nonempty field. Refresh `PLAN_BODY` from the full snapshot.
Confirm the readback matches the accepted change before rerating or moving to the next finding.

### Pass 1: Information Architecture

Put any Hard Rejections from independent checks first. Check each screen's purpose, what the user
sees first, second, and third, its primary action, supporting context, navigation location, and
relationships to other screens. Remove unnecessary interface elements before adding any.

Specify the information hierarchy and an ASCII screen/navigation diagram. If only three elements
could remain above the fold, name those three and explain why they carry the current task.

### Pass 2: Interaction State Coverage

For every user-visible feature, specify loading, empty, error, success, and partial states. Describe
what the user actually sees rather than only backend behavior. Write the state table:

```text
FEATURE | LOADING | EMPTY | ERROR | SUCCESS | PARTIAL
--------|---------|-------|-------|---------|--------
...     | ...     | ...   | ...   | ...     | ...
```

Empty states provide context and a primary action. Errors explain what happened and how to recover.
Loading and partial results need concrete visible feedback, not unspecified waiting.

### Pass 3: User Journey and Emotional Arc

Trace the main flow and the experience changes as the user moves through it. Identify uncertainty,
loss of trust, and unnecessary thinking, and specify the design that supports the desired experience:

```text
STEP | USER DOES | USER FEELS | PLAN SPECIFIES?
-----|-----------|------------|----------------
...  | ...       | ...        | ...
```

Check the first five seconds, first five minutes, and long-term repeated use separately. Each
important action needs a visible response; a desired feeling alone is not an implementation spec.

### Pass 4: AI Slop Risk

Classify screens as marketing/landing, app UI, or hybrid and apply the main Skill's Page Type Rules,
Hard Rejections, Seven Litmus Checks, and AI Slop Blacklist. Reject generic patterns that do not
serve this requirement: decorative card grids, centered-everything layouts, unspecified "clean modern",
gradients without hierarchy, repeated section rhythm, a hero without a clear action, and cards used
only as layout containers.

Require specific typography, color, spacing, layout, content hierarchy, and motion. Labels remain
visible when form fields contain values. Body text is at least 16px with WCAG AA contrast.
If mockups were generated, Read every actual image and evaluate it against these rules. Give concrete
corrections for problems and ask whether to regenerate, using the same image checks, Board feedback,
confirmation, and approval process. Missing inspection follows Design Setup's explicit skipped rule;
it is not evidence of visual quality.

### Pass 5: Design System Alignment

When `DESIGN.md` exists, map proposed tokens and components to it. When absent, use repository patterns
and make the Plan's local constraints explicit. Write a reuse table naming existing components,
tokens, interaction patterns, and production files. Explain why any new element cannot use the
existing implementation. This review does not create or rewrite `DESIGN.md`.

### Pass 6: Responsive and Accessibility

Specify mobile and tablet deliberately: what moves, collapses, changes priority, or scrolls. Compare
with desktop and wide behavior instead of saying only "stack on mobile". Specify keyboard navigation,
screen-reader behavior, ARIA landmarks, color contrast, and touch targets of at least 44px for the
actual screens and controls in this Plan.

### Pass 7: Unresolved Design Decisions

List ambiguities that would make two implementations produce materially different user experiences.
For each, state the decision, the visible consequence of postponing it, the recommendation, and viable
alternatives. Use the same one-finding question and immediate update/read/rerate flow. Approved images
do not replace missing interaction or responsive requirements. Retain unanswered or explicitly
deferred pre-implementation decisions in Open Questions.

### Post-pass Mockup Update

After all seven passes and their TODO decisions, compare final Plan decisions with approved images.
Important changes include hierarchy/navigation; added or removed loading/empty/error/success/partial
states; primary actions, forms, layout, or content priority; typography, color, spacing, or motion;
mobile/tablet/desktop/wide behavior; and accessibility decisions that change visible controls or
interactions. Without important changes, confirm the current approved mockups still apply.

For this review's explicit text-only or unavailable-backend path, compare any retained image records
with the final text constraints. Update their Notes only as confirmed by the user; if no images
remain, report that there is no mockup to update. Keep this review on its text path without
re-entering image generation.

For this review's visual path, if important changes exist, use one AskUserQuestion:

- **Regenerate**: use the same screen directories and the host's image backend to create the updated
  options. Complete image checks, Board feedback, summary confirmation, and strict approval again.
- **Keep current mockups**: retain the approved images and directions, merging the confirmed final
  constraints not shown in those images into each record's Notes. Preserve still-valid constraints
  without repeating approval.

This is the single post-pass update. Do not nest another post-pass loop.

## Phase 5: Finalize and Publish

Confirm every Apply and Build decision already passed `update-base`, complete strict readback, and
its checks and rerating in the same `PLAN_TEMP`. Finalize does not rewrite base fields again.

### Merge Approved Mockups

If a new image was approved or an existing record changed by user decision, read the latest
`PLAN_SNAPSHOT.approvedMockups` and merge by screen into the complete final list. Keep records for
untouched screens. For a newly approved image, use the strict `approved_variant` and exact design
directory to identify its successful `variant-<A|B|C>.png` output. Use the actual absolute path.
For Keep current mockups, preserve `screen`, `path`, and `direction`, merging only `notes` and
retaining existing constraints. Remove a record only with explicit user confirmation.

When there is no new approval, do not create a new Approved Mockups section. When a merge is needed,
reserve its managed input:

```bash
PLAN_TMP_DIR="${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"
mkdir -p "$PLAN_TMP_DIR"
APPROVED_MOCKUPS_INPUT=$(mktemp "$PLAN_TMP_DIR/approved-mockups.XXXXXXXX.json")
printf 'APPROVED_MOCKUPS_INPUT=%s\n' "$APPROVED_MOCKUPS_INPUT"
```

Use Write to save this closed object with the entire final list at that exact path:

```json
{"mockups":[{"screen":"...","path":"<exact approved image path>","direction":"<approved direction>","notes":"<merged constraints>"}]}
```

Then update and strictly read:

```bash
bun ${PARAX_ROOT}/bin/parax-plan.ts replace-mockups \
  "$PLAN_TEMP" "$APPROVED_MOCKUPS_INPUT" || exit $?
PLAN_SNAPSHOT=$(bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP") || exit $?
printf '%s\n' "$PLAN_SNAPSHOT"
```

TypeScript owns the unique `## Approved Mockups` heading, fixed position, escaping, and four columns
`Screen/Section | Mockup Path | Direction | Notes`. Each screen has at most one row. Confirm the
complete readback matches the merged input before clearing it. Other Plan sections remain unchanged.
After that comparison, remove the input:

```bash
rm -f -- "$APPROVED_MOCKUPS_INPUT"
```

### Stage Implementation Tasks

Include only implementation work from this review's final decisions. Replace the entire
`Implementation Tasks` node; do not copy, append, or merge tasks from the incoming Plan or earlier
phases. With no work from this review, use the zero-task input below even if the Plan already has
tasks. Do not invent work for a finding that needs none. Image generation, Boards, feedback, and
review reporting are not application implementation tasks.

Synthesize findings into build-actionable semantic task records. Rejected and deferred
findings do not become tasks. The model supplies only the values; the Plan writer owns the
node heading, ordering, checkbox grammar, task IDs, separators, and final Markdown bytes.

Create one transient semantic input under the ParaX temporary directory:

```bash
PLAN_TMP_DIR="${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"
mkdir -p "$PLAN_TMP_DIR" || exit $?
IMPLEMENTATION_TASKS_INPUT=$(mktemp "$PLAN_TMP_DIR/implementation-tasks.XXXXXXXX.json") || exit $?
printf 'IMPLEMENTATION_TASKS_INPUT=%s\n' "$IMPLEMENTATION_TASKS_INPUT"
```

Use the host's file editor to write exactly one JSON object at the printed path. In a new shell,
set `IMPLEMENTATION_TASKS_INPUT` to that same printed path and `PLAN_TEMP` to the working Plan path
before running the writer. If the input
write fails, keep the error and pause staging. Do not use a heredoc, redirection, `jq`, or
hand-written Markdown for this Plan node. With tasks, use:

```json
{
  "tasks": [
    {
      "checked": false,
      "priority": "P1",
      "component": "storage",
      "title": "Handle failed writes",
      "surfacedBy": "plan-design-review — specific finding text",
      "effortHuman": "~2h",
      "effortCc": "~45min",
      "files": ["src/storage.ts", "test/storage.test.ts"],
      "verify": "bun test test/storage.test.ts"
    }
  ],
  "placeholder": null
}
```

With no actionable task, write `{"tasks":[],"placeholder":"No new tasks from plan-design-review."}`.
Every new task in this phase must use `checked: false`. The root and task fields are closed.
Priorities are only `P1 | P2 | P3`;
`effortHuman` and `effortCc` use `~<positive integer><min|h|d|w>`, such as `~15min`,
`~2h`, `~3d`, or `~1w`; `files` must be a non-empty string array for every task.
The Plan writer renders the values as `Human effort: ~2h` and `Claude Code effort: ~45min`
lines. Preserve array order: the TypeScript
writer assigns `T1`, `T2`, and later IDs from that order. Then stage exactly one fixed node:

```bash
: "${PLAN_TEMP:?set PLAN_TEMP to the complete staged Plan path}"
bun "${PARAX_ROOT}/bin/parax-plan.ts" replace-tasks \
  "$PLAN_TEMP" "$IMPLEMENTATION_TASKS_INPUT" || exit $?
```

If parsing or staging fails, keep the input, working Plan and diagnostic. This step never writes
JSONL or changes the durable Plan. Retain the input: standalone reviews publish the phase artifact
after the complete Plan succeeds; under Autoplan the parent uses it for pre-gate aggregation.

Task priorities describe implementation work: P1 must be resolved before release, P2 should land on
this branch, and P3 is a follow-up TODO. Design Review itself remains informational and does not become a Ship gate. If a finding produced no actionable task, do not invent one.

### Publish the Business Plan

Strictly read the complete business revision again, then publish to the selected Plan and read it:

```bash
bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP" || exit $?
bun ${PARAX_ROOT}/bin/parax-plan.ts publish-revision \
  "$PLAN_FILE" "$PLAN_TEMP" || exit $?
PLAN_SNAPSHOT=$(bun ${PARAX_ROOT}/bin/parax-plan.ts read-published "$PLAN_FILE") || exit $?
printf '%s\n' "$PLAN_SNAPSHOT"
```

A failed or unconfirmed publication stops before phase task publication, TODOs, or logs. Preserve the exact paths,
accepted decisions, and actual command outcomes for Same-run Continuation.

### Publish Independent Phase Tasks

Before publication, use the retained input and the task node from the successful Plan transaction and its strict Plan readback.
The selected plan-design-review tasks must match this phase's final decisions. Publish zero tasks only if this
phase completed with none. If the input belongs to another phase or the results disagree, keep the
input and resolve the discrepancy before publishing. The publisher validates every `Surfaced by` source as a supported planning phase, then
selects only this phase's tasks. Other valid phases are not rejected and do not enter this phase's record.
Invalid planning sources are rejected; a missing task node is an error.

```bash
PHASE_TASKS_PUBLISHED=$(bun "${PARAX_ROOT}/bin/parax-phase-tasks.ts" publish 'plan-design-review' "$PLAN_FILE" "$PLAN_FILE") || exit $?
printf '%s\n' "$PHASE_TASKS_PUBLISHED"
PHASE_TASKS_FILE="${PHASE_TASKS_PUBLISHED#PHASE_TASKS_PUBLISHED=}"
bun "${PARAX_ROOT}/bin/parax-phase-tasks.ts" read "$PHASE_TASKS_FILE" || exit $?
```

The publisher strictly reads the supplied complete Plan task source and binds the result to the
selected durable Plan. Keep the returned `PHASE_TASKS_PUBLISHED=<path>`. If publication is unconfirmed,
keep the input and diagnostic; do not claim success. Resolve the write's status before any needed retry.
A failed delivery read leaves the published Plan and phase artifact intact. Keep the exact path, input and
read error. Resume the read at that path without publishing again. Match the returned path to the publish receipt, the phase to plan-design-review, and the Plan basename to the selected Plan.
Compare `task_count` and the ordered rows with this phase's retained tasks: priority, component, title, finding,
both effort values, files and verification. The phase prefix of `Surfaced by` matches the file header; its finding
text becomes `source_finding`. Task IDs and checkboxes belong to the Plan, not the JSONL rows.
The publisher records its checkout's commit and branch. Compare them only with independent evidence from the time of publication;
otherwise report the values as recorded. A later HEAD is not that evidence. Keep the input and pause the affected handoff on a mismatch.
Display the exact task artifact path and confirmed task list. No separate Git check is required for design delivery.

After the delivery read and required comparisons succeed, clean up in a separate step. Set `IMPLEMENTATION_TASKS_INPUT` to the retained path in that shell:

```bash
rm -f -- "$IMPLEMENTATION_TASKS_INPUT"
```

Report a cleanup error as such and continue with the confirmed result; do not repeat the publication.
The project directory holds `tasks-plan-design-review-{YYYYMMDD}-{HHMMSS}.jsonl`. Only the latest artifact for the same Plan and phase can be reused, and only when its
full commit, branch, and complete task contents match. Otherwise the publisher creates a new artifact,
even when its contents match an older artifact. Each task retains both effort values;
phase, Plan, commit, current branch, and task count appear once in the file-level record. A completed
zero-task phase contains only that `phase-complete` record with `task_count:0`.

The strict result supplies the task list and exact file path to show the user. Priorities describe
implementation work: P1 before release, P2 in the same branch, and P3 later TODO. They do not turn
this informational design review into a Ship gate.

### Write Approved TODOs

Process only the retained Add to TODOS.md decisions, after both Plan and tasks were published and
strictly read. Do not ask those choices again. Use `plan-design-review`, the exact Plan, and finding
to form each stable `sourceKey`. Keep each returned ID, state, and `changed` result. Skip writes
nothing; Build is already in the Plan and phase tasks. Completed TODOs from the audit remain history.

Handle proposed backlog work one item at a time. An item the user already decided during this run is not asked again. For the same proposal and input, reuse any successful `add` receipt from this run (including `false/completed`) without writing again. For an undecided item, explain the work, why it is worth tracking, and any known cost or dependency that affects the choice. Then ask once for Add or Skip. Skip writes nothing.

After an explicit Add decision, prepare one temporary JSON file with the fields and order in `${PARAX_ROOT}/docs/TODOS-format.md`. Do not stage formal Markdown. Use a stable `sourceKey` derived from the producing Skill, selected Plan or run identity, and finding identity. Use the host's file editor for the temporary JSON; assign its quoted absolute path to `TODO_INPUT` on a separate line before running the write command in the same shell call.

```bash
bun "${PARAX_ROOT}/bin/parax-todos.ts" add "$TODO_INPUT"
```

Report the returned ID using `changed` and `state`: `true/open` means the open item was created or updated; `false/open` means it was already open and unchanged. For `false/completed`, keep the Add decision and report the historical ID: this deferral was not recorded as open. Changed content for a completed identity is rejected. Do not hand-edit the formal file or invent another TODO format. This path never completes an item.

Keep the input, original diagnostic, decisions, and confirmed receipts when a TODO write fails. If the command was rejected before writing (for example, an invalid input path or JSON), report the failed attempt without another check and follow the caller's failure rule.

If the write result is unclear and a dependent step or retry needs it, pass `check` as the only argument to the same `parax-todos.ts` used for the write. Compare the intended state with the canonical result: use the known item ID and its intended fields for a single item, or the intended document for init or reorganize. For add, `sourceKey` is absent from the snapshot; matching text alone does not identify this finding's item. A missing file or an identifiable target lacking the intended change means the change is not present now. If the state is confirmed, use it without replaying the write. If identity, content, or the read is inconclusive, report the result as unknown and pause only what depends on it. Keep other successes and do not retry automatically.

A TODO failure stops with the actual error; previously published Plan, tasks, and successful TODOs
remain valid.

## Phase 6: Completion and Handoff

### Completion Summary

After Plan, tasks, and approved TODOs succeed, show:

```text
DESIGN PLAN REVIEW — COMPLETION SUMMARY

System Audit
Initial Design Rating
Pass 1: initial → final
Pass 2: initial → final
Pass 3: initial → final
Pass 4: initial → final
Pass 5: initial → final
Pass 6: initial → final
Pass 7: resolved / deferred
Not in scope count
What already exists
TODO proposed / added / built / skipped
Mockups generated / approved
Decisions made
Decisions deferred
Overall design score: initial → final
```

Also report Pass 7's initial and final score. Freeze `initial_score` as Phase 2's whole-Plan score and
`overall_score` as the whole-Plan score after seven passes and post-pass, both integers from 0–10.
`decisions_made` counts only user-decided design changes or accepted outcomes written into the
published Plan. `unresolved` counts unanswered or explicitly deferred pre-implementation decisions.
Use these frozen numbers in the Review Log; Dashboard and Report consume the same values.

Only if all seven final pass scores are at least 8, say:

```text
Plan is design-complete.
After implementation, run /parax:design-review for visual QA.
```

Otherwise name the unresolved content and the user's decisions without claiming design-complete.
This seven-pass threshold is separate from Review Log's whole-Plan clean rule.

### Review Log

If the Plan has no UI, skip this ledger write.

**PLAN MODE EXCEPTION:** For a Plan with UI, write the review to the ParaX state root even in Plan Mode.
After publishing the Plan and phase tasks, use the four verified values from the
Completion Summary. Normally, save approved TODOs before this ledger write. If the host forbids writing project TODOs in Plan Mode, keep the approved items pending and continue with the ledger and report; save those TODOs after exiting Plan Mode without asking again. Pass only the fields shown below:

```bash
PLAN_DESIGN_REVIEW_INPUT='{"planDesignReview":{"initial_score":N,"overall_score":N,"unresolved":N,"decisions_made":N}}'
printf '%s' "$PLAN_DESIGN_REVIEW_INPUT" |
  bun "${PARAX_ROOT}/bin/parax-review-log.ts" write-plan-design-review "$PLAN_FILE" || exit $?
```

`initial_score` is Phase 2's whole-Plan score. `overall_score` is the whole-Plan score after
all seven passes and post-pass. Both are integers from 0–10. `unresolved` counts unanswered or
explicitly deferred pre-implementation design decisions. `decisions_made` counts user-confirmed
design decisions written into the published Plan. Counts are non-negative integers.

TypeScript strictly validates the input and exact Plan, derives `type`, `ts`, canonical Plan
basename, `status`, and current short `commit`, then writes the current branch's Review Log.
Status is `clean` when `overall_score >= 8` and `unresolved = 0`; otherwise `issues_open`.
This Review Log status is separate from the caller's design-complete requirements.

Retain the actual success result.

If a write fails, report the actual error and retain the input. If the diagnostic establishes that
nothing was saved, say that this write did not save a record and skip the readback. Do not resend input the writer rejected as invalid.

If saving is uncertain, use `read --branch` on the original branch. Match the Plan, commit at the time
of the write, type, phase if present, and complete semantic values.
An older matching row alone does not confirm a new append.
If the complete result is confirmed saved, use those records and continue without another write.
If reading fails, report the read error as well. If the original branch or the outcome of this write is unclear,
report saving as unconfirmed and pause only the steps that need this result. Keep earlier successful writes.

If the record was not saved, leave its dependent steps paused; do not retry automatically.

Only after the required record is confirmed saved, continue with the shared
Dashboard and Report from these frozen values.

## Capture Decisions

Apply this rule throughout this skill, from its first step: as soon as a durable decision forms — an architecture, scope, tool, or vendor choice that should constrain future work or sessions, or a reversal of an existing durable decision — record it before continuing the current step. This covers decisions the user explicitly confirmed and decisions you made within the authority the user gave you. An explicit confirmation is enough; do not ask for it again. Skip ordinary one-round choices, drafts, unapproved suggestions, and a decision the question rules already recorded in full (reuse that record and its id). Do not record every design option, image approval, or finding as a durable decision. No `PLAN_FILE`, `PLAN_SNAPSHOT`, or saved artifact is required.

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

After each write attempt, read the active snapshot:

```bash
bun "${PARAX_ROOT}/bin/parax-decision.ts" read-active
```

Report any diagnostics on stderr, even when the read succeeds. On success, use the JSON array to check the relevant records; the snapshot includes active decisions from across the project. If the command fails or stdout is not a JSON array, explain why the snapshot could not be read. A readback error does not undo a confirmed write.

Report any write error. If a write or readback fails, identify the affected decision and continue the current step. Image approval, Taste, design-system publication, Plan write-back, and Learning keep their own confirmation, write, and timing rules; the Decision Log never replaces them.

## Review Status

After writing the current review record, generate the Dashboard and Review Report together. If Claude and Codex both reviewed the Plan and both sets of findings are visible in this session,
compare them and set `CROSS_MODEL` to one line describing the overlap or stating that there is none.
Otherwise, leave it empty. TypeScript prints it as the report's CROSS-MODEL
line before VERDICT; the Dashboard does not show it. Pass each open decision verbatim as a separate single-line argument.
For example, use `--unresolved "$OPEN_ITEM"` with the text stored in `OPEN_ITEM`. Add one such argument per item
before `|| exit $?`; omit the option when nothing is open. TypeScript lists these items in the report's final unresolved-decisions status
together with the unresolved count from the other review types; the Dashboard does not show them.

```bash
: "${PLAN_FILE:?set PLAN_FILE to the selected durable Plan path}"
bun "${PARAX_ROOT}/bin/parax-review-log.ts" render-report "$PLAN_FILE" --review plan-design-review \
  --cross-model "${CROSS_MODEL:-}" || exit $?
```

Retain the complete returned object as `REVIEW_OUTPUT`. Its closed shape is
`{"dashboard":"<complete generated text>","reportPath":"<exact managed report path>"}`.
Display `REVIEW_OUTPUT.dashboard` verbatim before the Plan File Review Report step publishes
`REVIEW_OUTPUT.reportPath`. Both outputs come from one strict Ledger read and share the same fresh Plan-bound records;
the Report also includes fresh branch-scoped Codex evidence. The report file has already passed strict
readback. A failure stops both outputs; never use a partial result. If the inputs change, regenerate
using the current exact Plan and review inputs.

The command strictly reads every Review Ledger candidate. For the Dashboard, it keeps only records
bound to this exact Plan, ignores records older than seven days, selects the latest record per type,
counts runs, and computes commit drift. The rows are Plan Review, Outside Voice, Plan Eng Review, Plan Design Review, and Plan Case Review.
Case shows its actual runs, status, findings and unresolved count; it grants no Ship clearance.
Case outside results are excluded from the planning Outside Voice row.
Outside Voice combines the exact Plan's `outside-voice` records with
`phase:"plan-review"` or `phase:"plan-eng-review"`, counts both, and displays the latest. Its
status displays `source`, `findings`, and the consensus counts, which are zero for these single-source
records. Branch-scoped Outside Voice rows from other phases do not feed
this Dashboard. `autoplan-voices` and `design-outside-voices` are audit-only and do not feed the
Dashboard, Report, or gates. The Dashboard also displays the effective `skip_eng_review` value
without changing any review status.

Standalone Plan Design Review's Status cell shows its status, initial and final scores, unresolved count, and
decisions made. Autoplan design records display their status and source without fabricated scores. TypeScript owns the five table columns, row order, status labels, mode, configuration
value, and final bytes. Do not parse JSONL, calculate counts, shell out for another HEAD, or rebuild
the Dashboard in model output.

A missing Ledger family is a valid empty history. A malformed, ambiguous, or unreadable Ledger is a
hard failure: STOP and report the concrete error. Never turn malformed history into an empty table.

## Plan File Review Report

After displaying the Dashboard from `REVIEW_OUTPUT`, publish the already generated body at
`REVIEW_OUTPUT.reportPath`. Do not read the Ledger again or regenerate the report. Do not calculate
values or rewrite the generated Markdown.

TypeScript owns the Review / Trigger / Why / Runs / Status / Findings table with Plan Review, Outside
Voice, Plan Eng Review, Plan Design Review, Plan Case Review, and Codex Review rows. The Codex Review row
uses this branch's `codex-review` records, which carry no Plan, and says it is this branch's result. Outside Voice includes only the selected Plan's
`outside-voice` records with `phase:"plan-review"` or `phase:"plan-eng-review"`, counting both and
displaying the latest. The report uses the latest fresh Plan Review,
Plan Design Review, Plan Case Review, and Plan Eng Review to list clean reviews.
It appends `eng review required` when Eng Review is not clean and not skipped globally. This summary
neither changes any review's status nor requires another review to pass before this Skill completes.
TypeScript also owns the applicable CODEX summary, VERDICT, MODE, SCOPE, and the final unresolved-decisions
status: the unbolded `NO UNRESOLVED DECISIONS`, or a `**UNRESOLVED DECISIONS:**` block with one bullet per
open item the Review Status step passed for this review, followed by `+ N unresolved from prior reviews`
when the other review types' latest fresh records still leave N > 0 unresolved. The CROSS-MODEL line appears only when
the Review Status step passed a one-line overlap analysis to render-report; TypeScript places it before VERDICT.

Set `REVIEW_REPORT_TEMP` to the exact `REVIEW_OUTPUT.reportPath`, then prepare a new complete revision:

```bash
: "${PLAN_FILE:?set PLAN_FILE to the selected durable Plan path}"
: "${REVIEW_REPORT_TEMP:?set REVIEW_REPORT_TEMP to REVIEW_OUTPUT.reportPath}"
bun "${PARAX_ROOT}/bin/parax-plan.ts" prepare-revision "$PLAN_FILE" || exit $?
```

Retain the returned exact `PLAN_TEMP` path as `REPORT_PLAN_TEMP`, then publish:

```bash
: "${REPORT_PLAN_TEMP:?set REPORT_PLAN_TEMP from prepare-revision}"
bun "${PARAX_ROOT}/bin/parax-plan.ts" replace-review-report \
  "$REPORT_PLAN_TEMP" "$REVIEW_REPORT_TEMP" || exit $?
bun "${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$REPORT_PLAN_TEMP" || exit $?
bun "${PARAX_ROOT}/bin/parax-plan.ts" publish-revision \
  "$PLAN_FILE" "$REPORT_PLAN_TEMP" || exit $?
REPORT_PLAN_SNAPSHOT=$(bun "${PARAX_ROOT}/bin/parax-plan.ts" read-published "$PLAN_FILE") || exit $?
printf '%s\n' "$REPORT_PLAN_SNAPSHOT"
rm -f -- "$REVIEW_REPORT_TEMP" || printf 'Report published; temporary file cleanup failed: %s\n' "$REVIEW_REPORT_TEMP" >&2
```

The existing Plan writer owns the unique terminal `## PARAX REVIEW REPORT` heading. Do not retain a
`## PARAX CASE REPORT` node. The Plan Case Review row uses actual same-Plan records and keeps the exact
independent CASE file link in its Findings cell, labeled with its actual filename. The link alone is not review or implementation evidence.
Other review updates preserve or regenerate that same correct link without copying BDD into the Plan. Retain the strict `REPORT_PLAN_SNAPSHOT`. A revision failure preserves the report input
for diagnosis; do not remove it before publication and strict readback succeed.

On failure, keep the report input, any remaining revision file, and the diagnostic.
If publication never started or the writer explicitly rejected the revision without writing to the Plan, report that this attempt did not publish and skip the readback.
If the writer succeeded but the final read failed, report both results. Keep the report input;
resume with the missing read, not another publication, once the read error is resolved.

If the writer's outcome is unclear, use `bun "${PARAX_ROOT}/bin/parax-plan.ts" read-published "$PLAN_FILE"`
and compare the terminal report in its `body` with this run's report input. If the expected report is in place,
retain that snapshot as `REPORT_PLAN_SNAPSHOT` and finish normal cleanup without another write.
If the recovery read fails, report its diagnostic too. While the result remains unclear, stop only work
that needs a verified report. Only after confirming that publication did not take place and resolving the cause
may you finish the unfinished steps, at most once. If that attempt fails, apply the same outcome rules and make no further write.

_Capture learnings_: if you found something this session that will save time in a future session, record it. Choose the source and confidence that fit the evidence; the values below are examples. Pass the completed record to the command as one line of JSON:

```bash
bun "${PARAX_ROOT}/bin/parax-learning.ts" log <<'JSON'
{"type":"TYPE","key":"short-key","insight":"one-line description","confidence":8,"source":"observed","skill":"plan-design-review","files":["path/to/file"]}
JSON
```

If the command exits with code 0, report that the learning was saved. If logging fails, report the actual error,
skip this optional record, and continue independent work with the results already obtained.

**key:** Use a short identifier with letters, digits, hyphens, and underscores only. To update a learning, reuse its type and key. The log keeps both entries; search returns the latest one.
**Types:** `pattern` (reusable approach), `pitfall` (mistake to avoid), `preference` (a preference the user stated), `architecture` (structural decision), `tool` (library or framework), `operational` (environment, CLI, or workflow), `investigation` (root cause).
**Confidence:** Use an integer from 1 to 10 (7.5 is rejected). Use 8–9 for a pattern you verified in the code, 4–5 for a tentative inference, and 10 for an explicit user statement.
**Source:** Use `observed` for something you verified directly, `inferred` for a conclusion you drew, `user-stated` for something the user explicitly told you, or `cross-model` when models already agree on the finding. Scores for user-stated and cross-model records do not decay.
**skill:** Keep the prefilled Skill name. It identifies where the learning came from; search does not match on it.
**files:** Include the repository paths this learning refers to, or omit this field if there are none. Pruning flags references to files that no longer exist.
**The bar:** log only real discoveries, not obvious facts or things the user already knows; the test is
whether a future session would save time by knowing it. One real insight beats ten generic notes.

### Handoff

Show the exact absolute `PLAN_FILE` value for the published Plan, exact independent task path,
approved mockup paths when present, and the completed review result. Use the Dashboard and its
effective `skip_eng_review` value to offer:

- `/parax:plan-eng-review` when `skip_eng_review=false` and Eng Review is missing or may be stale;
- `/parax:plan-case-review` when Eng Review is current;
- `/parax:design-shotgun` to explore additional visual directions;
- `/parax:design-html` to turn approved images into interactive HTML;
- `/parax:design-review` for visual QA after implementation when all seven final scores reach 8;
- `/parax:design-consultation` when the project needs `DESIGN.md`;
- ending this review here, always available.

Handoff displays options without invoking another Skill. Design Review is informational; Eng Review
remains the default shipping gate. Return to the main Skill's Section self-check and Exit Plan Mode
gate before ending.
