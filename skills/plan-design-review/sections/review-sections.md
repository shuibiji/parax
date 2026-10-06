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

**Anti-shortcut clause:** The recorded verdict is the OUTPUT of the interactive review,
not a substitute for it. Finding issues and dumping them straight into that record —
without walking the user through them via AskUserQuestion — is the precise failure mode this
clause exists to block. If you have ANY non-trivial finding, the path from finding to verdict
goes THROUGH AskUserQuestion. Zero findings in every dimension is the only path to a verdict
that bypasses AskUserQuestion. If you catch yourself wanting to record the verdict with
unresolved findings before asking, stop and call AskUserQuestion now — that is the shortcut,
recognize it. The same rule forbids the other shortcuts: deleting or weakening a test to make
the suite green, narrowing a check so it can no longer fire, or marking a box ticked without
doing the work behind it.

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
: "${PLAN_TEMP:?set PLAN_TEMP to the complete staged Plan path}"
PLAN_TMP_DIR="${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"
mkdir -p "$PLAN_TMP_DIR"
IMPLEMENTATION_TASKS_INPUT=$(mktemp "$PLAN_TMP_DIR/implementation-tasks.XXXXXXXX.json")
printf 'IMPLEMENTATION_TASKS_INPUT=%s\n' "$IMPLEMENTATION_TASKS_INPUT"
```

Write exactly one JSON object to `IMPLEMENTATION_TASKS_INPUT` with the Write tool. Do not use a
heredoc, redirection, `jq`, or hand-written Markdown for this Plan node. With tasks, use:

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
The root fields and every task field are closed. Priorities are only `P1 | P2 | P3`;
`effortHuman` and `effortCc` use `~<positive integer><min|h|d|w>`, such as `~15min`,
`~2h`, `~3d`, or `~1w`; `files` must be a non-empty string array for every task.
The Plan writer renders the values as `Human effort: ~2h` and `Claude Code effort: ~45min`
lines. Preserve array order: the TypeScript
writer assigns `T1`, `T2`, and later IDs from that order. Then stage exactly one fixed node:

```bash
bun ${PARAX_ROOT}/bin/parax-plan.ts replace-tasks \
  "$PLAN_TEMP" "$IMPLEMENTATION_TASKS_INPUT" || exit $?
```

A parser, shape, or staged-write failure leaves both `PLAN_TEMP` and
`IMPLEMENTATION_TASKS_INPUT` available for diagnosis and leaves `PLAN_FILE` unchanged. An exact
successful retry replaces the one owned node with the same canonical bytes; it never duplicates the
heading or task IDs. Retain the semantic input until the caller publishes the complete Plan. Do not
publish the phase artifact before the Plan publication succeeds.

Task priorities describe implementation work: P1 must be resolved before release, P2 should land on this branch, and P3 is a follow-up TODO. Design Review remains informational and does not become a Ship gate. If a finding produced no actionable task, do not invent one.

The caller publishes the phase task artifact only after the complete Plan transaction succeeds. The
separate phase-publication rule performs that terminal step; this staging rule never writes JSONL.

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

Run the production publisher only after the complete Plan command has reported success and its strict readback has succeeded:

```bash
PHASE_TASKS_PUBLISHED=$(bun ${PARAX_ROOT}/bin/parax-phase-tasks.ts publish 'plan-design-review' "$PLAN_FILE" "$PLAN_FILE") || exit $?
PHASE_TASKS_FILE="${PHASE_TASKS_PUBLISHED#PHASE_TASKS_PUBLISHED=}"
PHASE_TASKS_SNAPSHOT=$(bun ${PARAX_ROOT}/bin/parax-phase-tasks.ts read "$PHASE_TASKS_FILE") || exit $?
printf '%s\n' "$PHASE_TASKS_SNAPSHOT"
printf '%s\n' "$PHASE_TASKS_PUBLISHED"
```

The TypeScript publisher strictly reads the published Plan's Implementation Tasks node and binds the artifact to that exact Plan. Retain the full PHASE_TASKS_SNAPSHOT with path, metadata, and tasks. Compare phase, exact Plan basename, full commit, task count, and all task contents with the retained input and this publication. Display the exact task artifact path and confirmed task list, then remove IMPLEMENTATION_TASKS_INPUT. An exact retry with the same phase, Plan, full commit, and complete task contents reuses the existing artifact. Multiple identical publication results stop with the shared publisher error. This standalone Skill does not automatically pass tasks to Plan Case or Implement. It owns the SLUG directory,
`tasks-plan-design-review-{YYYYMMDD}-{HHMMSS}.jsonl` filename, collision allocation, the compact file-level
`phase-complete` record, the task field set and order, LF bytes, one final newline, private mode, the
cross-process family lock, same-directory atomic publication, strict readback, and exact-retry
deduplication. A task row preserves both `effort_human` and `effort_cc` alongside its task
values; phase, Plan, commit, and task count appear once in the file-level record. A successful zero-task run contains only that record with `task_count:0`.
A failed or interrupted publication never exposes a partial consumable JSONL file. Keep
`IMPLEMENTATION_TASKS_INPUT` on failure for diagnosis and remove it only after success.

The strict result supplies the task list and exact file path to show the user. Priorities describe
implementation work: P1 before release, P2 in the same branch, and P3 later TODO. They do not turn
this informational design review into a Ship gate.

### Write Approved TODOs

Process only the retained Add to TODOS.md decisions, after both Plan and tasks were published and
strictly read. Do not ask those choices again. Use `plan-design-review`, the exact Plan, and finding
to form each stable `sourceKey`. Keep each returned ID, state, and `changed` result. Skip writes
nothing; Build is already in the Plan and phase tasks. Completed TODOs from the audit remain history.

Handle proposed backlog work one item at a time. An item the user already decided during this run is not asked again. For an item not yet decided, show the concrete item and ask once for an explicit Add decision or Skip decision. Skip writes nothing. Never batch several independent items behind one approval.

After an explicit Add decision, use the Write tool to create a temporary semantic JSON file with the exact fields and order documented in `${PARAX_ROOT}/docs/TODOS-format.md`. Do not stage formal Markdown. Use a stable `sourceKey` derived from the producing Skill, selected Plan or run identity, and finding identity. Then run:

```bash
bun ${PARAX_ROOT}/bin/parax-todos.ts add "$TODO_INPUT"
```

Consume the returned item ID, state, and `changed` value. An identical open retry is a no-op. Once `Fixed` exists, the semantic fields are immutable: an exact retry is a no-op and changed content stops. A completed identity follows the same immutable rule. Do not hand-edit the formal file or invent another TODO format. This path never completes an item.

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

After publishing and strictly reading the Plan, phase tasks, and approved TODOs, use the four frozen
Completion Summary numbers. Pass only this closed semantic object:

```bash
PLAN_DESIGN_REVIEW_INPUT='{"planDesignReview":{"initial_score":N,"overall_score":N,"unresolved":N,"decisions_made":N}}'
printf '%s' "$PLAN_DESIGN_REVIEW_INPUT" |
  bun ${PARAX_ROOT}/bin/parax-review-log.ts write-plan-design-review "$PLAN_FILE" || exit $?
```

`initial_score` is Phase 2's whole-Plan score. `overall_score` is the whole-Plan score after
all seven passes and post-pass. Both are integers from 0–10. `unresolved` counts unanswered or
explicitly deferred pre-implementation design decisions. `decisions_made` counts user-confirmed
design decisions written into the published Plan. Counts are non-negative integers.

TypeScript strictly validates the input and exact Plan, derives `type`, `ts`, canonical Plan
basename, `status`, and current short `commit`, then writes the current branch's Review Log.
Status is `clean` when `overall_score >= 8` and `unresolved = 0`; otherwise `issues_open`.
This does not replace the separate requirement that all seven passes reach 8 for design-complete.

No UI writes no row. A failed write stops before Dashboard and Report. Retain the actual success
result; do not append a successful row again or replay an unconfirmed write as if nothing was saved.
Continue with Decision Log, then the shared Dashboard and Report from these frozen values.

## Capture Decisions

After plan-design-review has published the accepted Plan and received its strict `PLAN_SNAPSHOT`, select only user-confirmed decisions that should constrain future Plans or sessions. Do not copy every Plan section, alternative, task, risk, draft choice, or review finding into the Decision Log. If nothing crosses that durability boundary, write nothing.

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

Report the actual error and the affected decision. If the save result is unconfirmed, say so explicitly. The published Plan and Review Log remain valid. Continue with Dashboard, Review Report, Learning, and Handoff. Do not claim an unconfirmed or failed decision was saved.

## Review Status

After writing the current review record, generate the Dashboard and Review Report together:

```bash
: "${PLAN_FILE:?set PLAN_FILE to the selected durable Plan path}"
bun ${PARAX_ROOT}/bin/parax-review-log.ts render-report "$PLAN_FILE" || exit $?
```

Retain the complete returned object as `REVIEW_OUTPUT`. Its closed shape is
`{"dashboard":"<complete generated text>","reportPath":"<exact managed report path>"}`.
Display `REVIEW_OUTPUT.dashboard` verbatim before the Plan File Review Report step publishes
`REVIEW_OUTPUT.reportPath`. Both outputs come from one strict Ledger read and the same filtered records;
the report file has already passed strict readback. A failure stops both outputs; never use a partial result.

The command strictly reads every Review Ledger candidate, keeps only records bound to this exact Plan,
ignores records older than seven days, selects the latest record per type, counts runs, and computes
commit drift. The four rows are Plan Review, Outside Voice, Plan Eng Review, and Plan Design Review.
Outside Voice combines the exact Plan's `outside-voice` records with
`phase:"plan-review"` or `phase:"plan-eng-review"`, counts both, and displays the latest. Its
status displays `source`, `findings`, and the consensus counts for `codex+subagent`; single-source
records display zero consensus counts. Branch-scoped Outside Voice rows from other phases do not feed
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
Voice, Plan Eng Review, and Plan Design Review rows. Outside Voice includes only the selected Plan's
`outside-voice` records with `phase:"plan-review"` or `phase:"plan-eng-review"`, counting both and
displaying the latest. The report uses the latest fresh Plan Review,
Plan Design Review, and Plan Eng Review to list clean reviews and sum their unresolved decisions.
It appends `eng review required` when Eng Review is not clean and not skipped globally. This summary
neither changes any review's status nor requires another review to pass before this Skill completes.
TypeScript also owns the applicable OUTSIDE VOICE summary, VERDICT, MODE, SCOPE, and final
`NO UNRESOLVED DECISIONS` or `UNRESOLVED DECISIONS: N` line.

Set `REVIEW_REPORT_TEMP` to the exact `REVIEW_OUTPUT.reportPath`, then prepare a new complete revision:

```bash
: "${PLAN_FILE:?set PLAN_FILE to the selected durable Plan path}"
: "${REVIEW_REPORT_TEMP:?set REVIEW_REPORT_TEMP to REVIEW_OUTPUT.reportPath}"
bun ${PARAX_ROOT}/bin/parax-plan.ts prepare-revision "$PLAN_FILE" || exit $?
```

Retain the returned exact `PLAN_TEMP` path as `REPORT_PLAN_TEMP`, then publish:

```bash
: "${REPORT_PLAN_TEMP:?set REPORT_PLAN_TEMP from prepare-revision}"
bun ${PARAX_ROOT}/bin/parax-plan.ts replace-review-report \
  "$REPORT_PLAN_TEMP" "$REVIEW_REPORT_TEMP" || exit $?
bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$REPORT_PLAN_TEMP" || exit $?
bun ${PARAX_ROOT}/bin/parax-plan.ts publish-revision \
  "$PLAN_FILE" "$REPORT_PLAN_TEMP" || exit $?
REPORT_PLAN_SNAPSHOT=$(bun ${PARAX_ROOT}/bin/parax-plan.ts read-published "$PLAN_FILE") || exit $?
printf '%s\n' "$REPORT_PLAN_SNAPSHOT"
rm -f -- "$REVIEW_REPORT_TEMP"
```

The existing Plan writer owns the `## PARAX REVIEW REPORT` heading and preserves an optional terminal
`## PARAX CASE REPORT`, placing the report immediately before it. Without CASE, the report remains
terminal. Retain the strict `REPORT_PLAN_SNAPSHOT`. A revision failure preserves the report input
for diagnosis; do not remove it before publication and strict readback succeed.

_Capture learnings_: if you found a durable, non-generic insight this session, log it:

```bash
printf '%s' '{"type":"TYPE","key":"short-key","insight":"one-line description","confidence":8,"source":"observed","skill":"plan-design-review","files":["path/to/file"]}' | bun ${PARAX_ROOT}/bin/parax-learning.ts log
```

The command must exit zero before the capture can be reported as complete. A non-zero exit means no record was written: report the exact validation or ledger error and STOP instead of claiming the learning was saved.

**key:** a short lowercase id — lowercase letters, digits, hyphens, and underscores only. It's the dedup id: same key+type supersedes the older entry, so reuse a key to update a prior learning. **Types:** `pattern` (reusable), `pitfall` (avoid), `preference` (user-stated), `architecture` (structural), `tool` (library/framework), `operational` (env/CLI/workflow), `investigation` (root cause finding). **Confidence:** an integer 1-10 (7.5 is rejected) — be honest: an observed pattern you verified in the code is 8-9, an inference you are not sure about is 4-5, an explicit user statement is 10. **Source:** `observed` | `inferred` | `user-stated` | `cross-model` — user-stated and cross-model never decay. **skill:** pre-filled with this skill's name (provenance only — search does not match on it) — keep it as is. **files:** the file paths this learning references — /learn's prune checks, for the learnings it reviews (up to 100), that they still exist and flags the learning as stale when they are deleted; omit if none apply. **The bar:** would this have saved 5+ minutes if a future session
had known it? Below that bar it is filler — one real insight > ten generic notes.

### Handoff

Show the exact absolute `PLAN_FILE` value for the published Plan, exact independent task path,
approved mockup paths when present, and the completed review result. Use the Dashboard and its
effective `skip_eng_review` value to offer:

- `/parax:plan-eng-review` when `skip_eng_review=false` and Eng Review is missing or may be stale;
- `/parax:plan-case` when Eng Review is current;
- `/parax:design-shotgun` to explore additional visual directions;
- `/parax:design-html` to turn approved images into interactive HTML;
- `/parax:design-review` for visual QA after implementation when all seven final scores reach 8;
- `/parax:design-consultation` when the project needs `DESIGN.md`;
- ending this review here, always available.

Handoff displays options without invoking another Skill. Design Review is informational; Eng Review
remains the default shipping gate. Return to the main Skill's Section self-check and Exit Plan Mode
gate before ending.
