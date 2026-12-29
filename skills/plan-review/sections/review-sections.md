<!-- AUTO-GENERATED from plan-review/sections/review-sections.md.tmpl — do not edit directly -->
## Phase 4: Review Sections

### Anti-shortcut clause

**The `## PARAX REVIEW REPORT` is the OUTPUT of the interactive review, not a substitute
for it.** Do not dump findings into a plan write instead of handling them.
If a non-trivial finding still needs a decision, follow the shared question flow
before the verdict: use AskUserQuestion or its existing unavailable-tool and failure exits;
a pending answer is not approval. Reuse an existing applicable decision instead of asking again.
If there are no findings, skip finding-related questions.

Use the latest strict `PLAN_SNAPSHOT` and this run's Plan Direction when available. Sections 1–10 always run at the depth in the mode table below. Within each check, cover the technical surfaces this Plan actually touches; explain what is inapplicable rather than proposing unrelated work. Evaluate Section 11 only for current UI scope outside Reduction; explain a skip. Recompute `UI_SCOPE` after any accepted scope change: check newly applicable sections in full and revisit affected checks.

For each substantive primary finding, including ones later fixed, count one `issues_found`; exclude outside findings. State the severity (`CRITICAL GAP | WARNING | OK`), Plan field and quoted evidence (or `MISSING`), code `file:line` (or `N/A`), impact, specific correction and the engineering preference behind it. Use the preamble's question format. Number issues, letter options, include doing nothing when reasonable. Reuse applicable decisions; ask one AskUserQuestion for each unsettled substantive finding and wait for the answer. When there are no issues, say `No issues, moving on` and continue. Apply each accepted change with the writers below and strictly read the same revision before the next question. Do not implement code.

### 1. Architecture

Draw the entire system with new and existing component boundaries, dependencies before and after, coupling, all four data-flow paths and state machines including invalid transitions. Identify bottlenecks at 10x and 100x, single points of failure, authorization at interfaces and mutations, one realistic failure per integration, and how long rollback would take. In expansion modes check clarity and reusable infrastructure; in Selective check the architectural fit of accepted additions.

### 2. Error & Rescue

Build a table per new fallible method, service or path: failure and exception class, whether rescued, response, user-visible result and test. Flag catch-alls, swallowed errors and generic logs without operation, argument and request context. Identify appropriate backoff, visible degradation or rethrow with context; specify the missing response for each gap. For Expansion include chaos scenarios; for Selective include them for accepted additions; for Hold map all applicable paths; for Reduction focus on critical paths. Distinguish malformed output, empty response, invalid JSON and refusal for model calls.

### 3. Security

Check new interfaces, parameters, paths and jobs; input validation for missing, empty, wrong-type, oversized and Unicode values; ownership and authorization on data access; secret storage and rotation; dependency history; sensitive data handling; injection boundaries and audit trails. Give threat, likelihood, impact and mitigation status for each finding.

### 4. Data Flow & Interaction

For each new data path, diagram `input -> validate -> transform -> persist -> output` with missing, empty, wrong type, oversized, exception, timeout, memory, duplicate key, conflict, lock, stale, partial and encoding paths. State how each is handled and tested. Check repeat submissions, stale tokens, deploy-time submits, navigation, slow network, retries in flight, changing pages of results, zero or large result sets, partially completed jobs, duplicate jobs and backlog. Give a correction for each unhandled case.

### 5. Code Quality

Check module conventions, duplication with file and line, naming by purpose, error handling patterns and specific missing cases. Flag premature abstraction and fragile happy-path logic. Propose simplification only for a concrete maintenance problem.

### 6. Tests

Diagram new user interactions, data flows, code paths, asynchronous jobs, external calls and error handling. For each show existing or planned unit, integration, system or E2E coverage; give a missing test's title, happy path, specific failure and edge case. Identify release-confidence, deliberately adverse and chaos tests, an inverted pyramid, timing/randomness/network/order dependencies and load coverage for frequent or heavy paths. For model or prompt files identified in CLAUDE.md, name the evals, cases and comparison baseline.

### 7. Performance

Check association preloading, production data size, indexes, caches, worst-case job payload, runtime and retries. Identify the three slowest new paths and estimated p99; assess connection-pool pressure for databases, Redis and HTTP.

### 8. Observability

For each new path check structured entry, exit and branch logs, healthy and failure metrics, trace IDs, alerts, day-one dashboard panels, reconstruction of a reported failure weeks later, administrative tooling and runbook response. A Failure Mode with `logged:no` or `logged:partial` is an observability finding. Apply the mode's operating standard, including accepted additions.

### 9. Deployment

Check backwards-compatible migrations and locks, feature flags, rollout order, mixed versions, staging, first five minutes and first hour checks, and automated smoke tests. Draw deployment and rollback diagrams. Consider release infrastructure in Expansion and the deployment risk of additions in Selective.

### 10. Long-Term Trajectory

Identify code, operational, test and documentation debt, harder future changes, onboarding needs, ecosystem direction and readability in twelve months. Rate reversibility from 1 (one-way) to 5 (easy to reverse). For expansion modes check future stages and reusable capabilities; in Selective check whether a rejected proposal was a prerequisite of an accepted one. Hold notes possible follow-ups; Reduction skips future-stage planning.

### 11. Design & UX

Only when `UI_SCOPE=yes` and mode is not `SCOPE_REDUCTION`, run the design-system consumer below with the latest strict `PLAN_SNAPSHOT`. Skip both the consumer and this check otherwise.

## Design System Artifact Policy

Read the root design system when the current step calls for it, including for visual briefs, UI planning or implementation, visual QA, and frontend design checks. Skip this read in code review for changes with no visual impact unless the step explicitly requires it.

```bash
bun "${PARAX_ROOT}/bin/parax-design.ts" system check
```

Exit zero with `status:"missing"` is the optional no-data state. Exit zero with
`status:"canonical"` returns the validated `project`, complete `content`, and all eight
fixed `sections`. A failed read does not mean missing. Report the actual error, leave the root file
untouched, and continue work that does not need it. Do not read root `DESIGN.md` directly.

When a Plan is selected, use `PLAN_SNAPSHOT.proposedDesign` and `PLAN_SNAPSHOT.approvedDesignDirection`
from the shared snapshot. A `null` field is absent. If a required Plan read fails, stop the work
that depends on that Plan; do not switch targets or reopen the Plan for separate section reads.

The fixed machine structure is `Product Context`, `Aesthetic Direction`, `Typography`,
`Color`, `Spacing`, `Layout`, `Motion`, and `Decisions Log` in that order. Semantic body
text follows the user's language. Use the available root system and selected Plan as context,
and apply the user's confirmed design choices.

This workflow is a consumer. Do not create or overwrite root `DESIGN.md`.
For a visual brief, follow the root system's style constraints. If it is missing, explore different
directions within the user's constraints and those of any selected Plan.
For a frontend design check, judge changes against the root system. Do not flag a pattern it endorses
as a design deviation. If the root system is missing, review the changes against general design principles.

Use the returned project design system together with `proposedDesign` and `approvedDesignDirection` from that same snapshot. These are read-only. Check information order, loading/empty/error/success/partial states, coherent journeys, generic UI choices, design consistency, responsive behavior, keyboard and screen-reader use, contrast and touch targets. Draw screen and state transitions. In Expansion also check the natural flow and small thoughtful improvements. For visible UI scope recommend `/parax:plan-design-review` before implementation; review rendered pages after implementation.

### Stage every accepted primary change

Use these writers at the point of each decision, not as a batch before Outside Voice:

1. Stage only the changed non-empty base fields as a flat JSON object. Each string contains the complete new field body. Pass it on stdin to `parax-plan.ts update-base "$PLAN_TEMP"`; skip the command when none changed. Only nested requirement clarification can change `independentReviewEvidence` and `reviewerConcerns`, under its own adoption rules. Inline Autoplan may also update the `Decision Audit Trail` in `reviewerConcerns` under its parent rules.
2. Submit the complete seven-field Failure Modes array (`codePath`, `failure`, `rescued`, `rescueAction`, `userSees`, `test`, `logged`) to `parax-plan.ts replace-failure-modes "$PLAN_TEMP" "$FAILURE_MODES_INPUT"`. Use `yes | no | partial` for `rescued` and `logged`. An empty array removes this section. A row with `rescued:no`, no test, and a silent user result is a `CRITICAL GAP`. Preserve the separate engineering registry.
3. Keep the complete task input for accepted implementable work only; exclude deferred and rejected work. Use the task writer below, including its empty-task form.

Synthesize findings into build-actionable semantic task records. Rejected and deferred
findings do not become tasks. The model supplies only the values; the Plan writer owns the
node heading, ordering, checkbox grammar, task IDs, separators, and final Markdown bytes.

Create one transient semantic input under the ParaX temporary directory:

```bash
PLAN_TMP_DIR="${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"
mkdir -p "$PLAN_TMP_DIR" || exit $?
IMPLEMENTATION_TASKS_INPUT=$(bun -e '
import {writeFileSync} from "node:fs";
import {join} from "node:path";
const path = join(process.argv[1], "implementation-tasks." + crypto.randomUUID() + ".json");
writeFileSync(path, "", {flag: "wx", mode: 0o600});
console.log(path);' "$PLAN_TMP_DIR") || exit $?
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
      "surfacedBy": "plan-review — specific finding text",
      "effortHuman": "~2h",
      "effortCc": "~45min",
      "files": ["src/storage.ts", "test/storage.test.ts"],
      "verify": "bun test test/storage.test.ts"
    }
  ],
  "placeholder": null
}
```

With no actionable task, write `{"tasks":[],"placeholder":"No new tasks from plan-review."}`.
Every new task in this phase must use `checked: false`. Use only the fields shown above.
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
a phase batch or changes the durable Plan. Retain the input: standalone reviews publish the phase artifact
after the complete Plan succeeds; managed single stages do the same. Only inline Autoplan returns the input for pre-gate aggregation.

Task priorities describe implementation work: P1 must be resolved before release, P2 should land on
this branch, and P3 is a follow-up TODO. If a finding produced no actionable task, do not invent one.

Immediately after each node write, `parax-plan.ts read-revision "$PLAN_TEMP"` replaces `PLAN_SNAPSHOT`. Preserve inputs and stop on a node-write or readback error. In Autoplan retain the exact phase input for the parent; do not run standalone Phase 5 or publication and handoff.

## Phase 5: Outside Voice

Share the strict working revision, never a database reference as a file path.

Run this phase only after all accepted Phase 2-4 changes reached the same `PLAN_TEMP` and its
latest strict readback is retained as `PLAN_SNAPSHOT`. Outside Voice is advisory and an unavailable
output does not block Phase 6.

### Planning outside-voice preflight

Keep the preflight JSON's `agent` as `REVIEW_AGENT` (codex, claude, agy, excluding claude).
Set it in each external call. Use its value for `<agent>` and uppercase it for `<AGENT>`.
Never try a third provider. If there is no preflight receipt, omit the agent field rather than guessing.

Check `bun "${PARAX_ROOT}/bin/parax-config.ts" get external_reviews` once for this review.
If `disabled`, skip this entire Outside Voice section. Do not probe, dispatch Claude, or write an outside record.
Print "Outside voice skipped (external_reviews disabled). Re-enable: `bun "${PARAX_ROOT}/bin/parax-config.ts" set external_reviews enabled`." and continue with the primary review's outputs.
If the configuration read fails, report the diagnostic and skip this entire Outside Voice section.
Continue with the primary review without probing, dispatching a reviewer, or writing an outside record.
If the command returns `enabled`, print: "Running the outside voice automatically (standard step). Disable: `bun "${PARAX_ROOT}/bin/parax-config.ts" set external_reviews disabled`." Then run
`bun "${PARAX_ROOT}/bin/parax-agent.ts" --host claude preflight` once and parse its JSON `exitCode`.
Only `exitCode === 0` makes the external reviewer available; any other result makes it unavailable. Never infer availability from
`available` alone. Keep the concrete result for the single external attempt below.

### Plan Review outside voice — one independent result

Prepare the outside review prompt after all sections of the primary review are complete.
The current session performs the primary review and is not an Outside Voice. If preflight skipped
this section, do not probe, invoke either reviewer, or write an outside record.

1. Run `mkdir -p "${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"`. Assemble one prompt for either reviewer.
   Begin with this filesystem boundary: "Review the maintainer's repository in read-only mode. Do not read or execute
installed assistant files under ~/.claude/, ~/.agents/ or ~/.gemini/, or at .claude/skills/ or agents/openai.yaml
at the repository root. Review the repository's own source, including its skills/ directory."
   Then include the latest strict PLAN_TEMP body, complete when its UTF-8 length is at most 30KB or
the same first 30KB at a valid UTF-8 boundary followed by [PLAN TRUNCATED TO FIRST 30KB] when larger;
its exact absolute path; the repository root; and the complete current Plan Direction when one exists, read by ID. Pass the content or a temporary copy, never the ID as a path. Do not include primary-review conclusions or another reviewer's output.
   Require one direct answer to: "Premises stated or assumed? Right problem? Alternatives dismissed too fast?
6-month regret? For each finding, state what is wrong, its severity, and a concrete fix." Focus on what the primary review
   missed: omitted assumptions, logical gaps, unnecessary complexity, unverified feasibility, missing
   dependencies or sequencing, and whether this is the right work to build. Require concrete findings
   with evidence, not a repeat of the primary review, and allow no further review dispatch.
2. Use Write, not a shell heredoc, to save the complete prompt as `planning-voice-plan-review-closed-<unique>.md` in that
   directory. Retain its absolute path as `OUTSIDE_VOICE_PROMPT_FILE`. If you cannot create the
   directory, read the required Plan, or save or open the shared prompt, report the error and take
   the no-result path in step 5. Both reviewers need that same input.
3. Managed single-stage: when external review is available and the prompt was saved, skip the direct call below.
   Save the prompt's absolute path as `reviewPath` with current events in `receiptPath`, keep the prompt
   and exit to release the slot. On resume read the parent's `reviewLog` for the actual answer instead
   of adapter JSON. Omit `reviewPath` and report only new events. Never repeat the call.
   Standalone only: if the external reviewer is available, invoke it exactly once; in that same command, set
   `REVIEW_AGENT` from preflight and `OUTSIDE_VOICE_PROMPT_FILE` to the exact prompt path:
   `CODEX_TIMEOUT_MS=300000 bun "${PARAX_ROOT}/bin/parax-agent.ts" --host claude run review --agent "$REVIEW_AGENT" < "$OUTSIDE_VOICE_PROMPT_FILE"`.
   Give this attempt at most 300000ms. If supported, use the existing adapter's timeout and a 360000ms Bash timeout.
   Otherwise start the command in the background and wait for the same call to finish.
   Read its terminal JSON. Only `status:"ok"` with non-empty `agent_text`
   is usable and gives `source: <agent>-only`. Do not dispatch Claude after a usable external result.
4. Only if the external reviewer is unavailable or its attempt fails, times out, or returns empty output, dispatch one
   fresh Claude subagent with the Agent tool, foreground. Set `run_in_background: false`. Give Claude the absolute path
   of the same prompt file (`OUTSIDE_VOICE_PROMPT_FILE`) and instruct it to read the file in full before reviewing the Plan.
   Give this attempt a 300000ms timeout and wait for its actual terminal result. A complete non-empty
   direct answer gives `source: subagent-only`. Partial or failed results are not usable. Do not retry
   either reviewer or request a third attempt.
5. Show the complete usable answer and name the reviewer who supplied it. If Claude supplied it and
   the fallback has not already been explained, give the reason from the original external probe or call.
   Retain the actual source and distinct findings. Include `host: claude` and `agent: <agent>` in the record. Omit `agent` if there is no preflight receipt or the receipt has no `agent`. Do not drop substantive findings. There is at most one usable Outside Voice;
   both consensus counts are zero. If neither attempt is usable, report the concrete failures and
   `source: unavailable`, continue with the primary review's outputs, and write no Outside Voice
   record. Do not invent evidence.
6. Keep the prompt until the attempted calls finish and their findings have been handled, then
   remove it if it was created. Report cleanup failure without erasing completed evidence.

Show every substantive outside finding and any disagreement with the primary review. If the user has
already settled an item, report their decision without asking again unless new evidence could change it.
For each item that needs a decision, use AskUserQuestion with four options:
A) accept it and change the Plan; B) keep the current Plan without re-arguing; C) investigate first, then
return to the same question; D) add it to TODOS.md through the Phase 6 TODO proposals.
When asking about a disagreement, include both claims and their evidence in the same question.
Recommend A or B in that question and explain in one sentence why the evidence favors it. Explain what
additional context could change the decision, if relevant. Agreement never authorizes a Plan change.
If a usable outside result has no tension with the primary review, note:
"No review tension — both reviewers agree."

Apply only accepted changes through the same typed base, Failure Modes, Implementation Tasks, and Plan
Direction writers used earlier. Run `bun "${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$PLAN_TEMP"` after each Plan write
and retain the result as `PLAN_SNAPSHOT`. Use that snapshot to recheck affected sections and review any
previously skipped section that now applies, following the Phase 4 rules for review depth.
Carry the latest snapshot into Phase 6. Deferred findings join the Phase 6 TODO proposals; rejected
findings do not change formal state.

Set `outsideVoice` to `null` when the pass is disabled or neither permitted attempt is usable. Otherwise retain host, agent, the actual
`source` (`<agent>-only` or `subagent-only`), distinct `findings` count, and
`consensus_confirmed: 0` and `consensus_disagree: 0` for the Phase 6 strict transaction. `unavailable` is display-only and must
not be persisted as an Outside Voice record. Omit `agent` if there is no preflight receipt or the receipt has no `agent`.

---

## Phase 6: Finalize and Publish

On every host carry the single real result or null from Phase 5. Never count it as a primary finding.

### Required Outputs

Display `NOT in scope` with a reason for each exclusion, `What already exists` and what will be reused, `Dream state delta`, the complete `Error & Rescue Registry`, and the `Failure Modes Registry` with critical gaps. In expansion modes show `Scope Expansion Decisions` (accepted, deferred, skipped) from Plan Direction without reopening them. Show applicable `Architecture`, `Data Flow`, `State Machine`, `Error Flow`, `Deployment`, and `Rollback` diagrams; give a reason for each N/A. Include the `Stale Diagram Audit` of ASCII diagrams in affected files and `Implementation Tasks`.

Persist accepted decisions in existing Plan fields: `nonGoals` for exclusions; `approachesConsidered` and `recommendedApproach` for compared and reused code; `recommendedApproach`, `successCriteria` or `nextSteps` for the ideal-state delta; `recommendedApproach` for architecture, flows and states; Failure Modes and `risksAndDrawbacks` for error handling; `distributionPlan` for deployment and rollback; `openQuestions` for unresolved decisions. Keep approved task work in the relevant fields and tasks. Do not add headings for session summaries or edit design, engineering or CASE artifacts.

### TODO proposals

Keep already approved Phase 3 deferrals for the TODO writer. For every undecided candidate present What, Why, Pros, Cons, Context (motivation, current state and starting point), separate estimates of human and AI-assisted effort based on the actual work, P1/P2/P3 and dependencies or blockers. Ask separately: **A)** Add to TODOS.md; **B)** Skip; **C)** Build in this Plan. Build changes the Plan and task input, not implementation code. Write and strictly read each change. If this run has a Plan Direction and vision or scope changed, rewrite it with the same `featureSlug` and strictly read the `PLAN_DIRECTION` ID just returned. Then revisit affected sections, including skipped ones that now apply. Redisplay affected final outputs, diagrams and tasks.

### Completion Summary

Before publication, display the mode, audit, approach and scope decisions; for each of the eleven sections, its counts, severity, checks or skip reason (include reversibility for Section 10). Summarize exclusions, reuse and ideal-state delta; error and failure registry counts and critical gaps; TODO proposals; scope counts and direction status; actual Outside Voice source or unavailability; diagrams and stale diagrams; all unanswered decisions without defaulting them. Keep the summary in the session. Freeze these main-review counts for the Ledger.

### Final staging check and durable publication

Include all Phase 5–6 accepted implementable work in the final task input. If it changed, emit and strictly read it again. Retain that same input for phase publication. Check all accepted changes, the requirement registry (absent when empty), tasks, unchanged identity and preserved nodes in the latest strictly read `PLAN_SNAPSHOT`; reuse it if the revision has not changed.

```bash
bun "${PARAX_ROOT}/bin/parax-plan.ts" publish-revision "$PLAN_FILE" "$PLAN_TEMP" || exit $?
bun "${PARAX_ROOT}/bin/parax-plan.ts" read-published "$PLAN_FILE" || exit $?
```

A failed publish stops downstream writes. If publication succeeded and only strict readback is outstanding, retry only `read-published` on that same `PLAN_FILE`. Retain the published `PLAN_SNAPSHOT` before proceeding.

### Publish phase tasks

Before publication, use the retained input and the task node from the successful Plan transaction.
The selected plan-review tasks must match this phase's final decisions. Publish zero tasks only if this
phase completed with none. If the input belongs to another phase or the results disagree, keep the
input and resolve the discrepancy before publishing. The publisher checks the Plan's task sources and publishes only this phase's tasks.

```bash
bun "${PARAX_ROOT}/bin/parax-phase-tasks.ts" publish 'plan-review' "$PLAN_FILE" "$PLAN_FILE" || exit $?
```

The publisher strictly reads the supplied complete Plan task source and binds the result to the
selected durable Plan. Keep the returned `PHASE_TASKS_PUBLISHED=<run_id>`. If publication is unconfirmed,
keep the input and diagnostic; do not claim success. Resolve the write's status before any needed retry.

After publication succeeds, clean up in a separate step. Set `IMPLEMENTATION_TASKS_INPUT` to the retained path in that shell:

```bash
rm -f -- "$IMPLEMENTATION_TASKS_INPUT"
```

Report a cleanup error as such and continue with the confirmed result; do not repeat the publication.
The project stores one ordered batch in `parax_phase_tasks`. Use the returned run ID for new and reused batches. A zero-task run stores only `empty-run` at order 0. Publication returns only the run ID; `read` returns `metadata.kind=phase-complete` and `task_count:0`.

Retain the exact run ID in `PHASE_TASKS_PUBLISHED` for handoff to Case. Preserve the published Plan and final input on a phase publication error.

### Persist approved TODOs

Pass only approved deferrals and Add choices. If restricted plan mode prohibits writing root TODOS.md, retain them, state that they are not yet saved, and continue through the Ledger, report and exit gate. Run this same add step after leaving plan mode with the original decisions.

Handle proposed backlog work one item at a time. An item the user already decided during this run is not asked again. For the same proposal and input, reuse any successful `add` receipt from this run (including `false/completed`) without writing again. For an undecided item, explain the work, why it is worth tracking, and any known cost or dependency that affects the choice. Then ask once for Add or Skip. Skip writes nothing.

After an explicit Add decision, prepare one temporary JSON file using the fields specified in `${PARAX_ROOT}/docs/TODOS-format.md`. Do not stage formal Markdown. Use a stable `sourceKey` derived from the producing Skill, selected Plan or run identity, and finding identity. Use the host's file editor for the temporary JSON; assign its quoted absolute path to `TODO_INPUT` on a separate line before running the write command in the same shell call.

```bash
bun "${PARAX_ROOT}/bin/parax-todos.ts" add "$TODO_INPUT"
```

Report the returned ID using `changed` and `state`: `true/open` means the open item was created or updated; `false/open` means it was already open and unchanged. For `false/completed`, keep the Add decision and report the historical ID: this deferral was not recorded as open. Changed content for a completed identity is rejected. Do not hand-edit the formal file or invent another TODO format. This path never completes an item.

Keep the input, original diagnostic, decisions, and confirmed receipts when a TODO write fails. If the command was rejected before writing (for example, an invalid input path or JSON), report the failed attempt without another check and follow the caller's failure rule.

If the write result is unclear and a dependent step or retry needs it, pass `check` as the only argument to the same `parax-todos.ts` used for the write. Compare the intended state with the canonical result: use the known item ID and its intended fields for a single item, or the intended document for init or reorganize. For add, structured `open` and `completed` items omit `sourceKey`, though `content` may include an encoded `parax-todo-source` comment; matching text alone does not identify this finding's item. A missing file or an identifiable target lacking the intended change means the change is not present now. If the state is confirmed, use it without replaying the write. If identity, content, or the read is inconclusive, report the result as unknown and pause only what depends on it. Keep other successes and do not retry automatically.

### Persist the Review Ledger transaction

Managed single-stage: use the entry's flat main record with `via: "autoplan"` instead of the standalone transaction below. For a usable outside result, send a separate JSON object to `parax-review-log.ts write`: `type: "outside-voice"`, `phase: "plan-review"`, the same `plan`, actual `source` and `findings`, `status` (`clean` for zero findings, otherwise `issues_found`), `consensus_confirmed: 0` and `consensus_disagree: 0`. Include known `host` and `agent`; omit `via`.

### Ledger write

**PLAN MODE EXCEPTION — ALWAYS RUN:** This command writes review metadata to
the ParaX state root (`${PARAX_STATE_ROOT:-$HOME/.parax}/`) after the selected Plan and phase tasks have been published. Normally, save approved TODOs before this ledger write. If the host forbids writing project TODOs in Plan Mode, keep the approved items pending and continue with the ledger and report; save those TODOs after exiting Plan Mode without asking again.

Use the seven verified values from this run's Completion Summary for `planReview`.
Pass only the fields shown below. Set `outsideVoice` to `null` when the pass is disabled or neither permitted attempt produced usable evidence;
otherwise provide `source`, `findings`, `consensus_confirmed`, and
`consensus_disagree`:

```bash
printf '%s' '{"planReview":{"unresolved":N,"critical_gaps":N,"issues_found":N,"mode":"<SCOPE_EXPANSION|SELECTIVE_EXPANSION|HOLD_SCOPE|SCOPE_REDUCTION>","scope_proposed":N,"scope_accepted":N,"scope_deferred":N},"outsideVoice":null}' | bun "${PARAX_ROOT}/bin/parax-review-log.ts" write-plan-review "$PLAN_FILE" || exit $?
```

A usable Outside Voice replaces `null` with
`{"source":"<subagent-only|codex-only|claude-only|agy-only>","findings":N,"consensus_confirmed":0,"consensus_disagree":0}`.
For outside evidence, append optional `host` (current host) and `agent` (selected external agent) when known. Use codex, claude or agy. Never guess a missing host. The agent must differ from the host and match the external source.
There is at most one usable outside result, so both consensus counts are zero. The main `issues_found` count is every primary-review finding this round, including fixed ones, and excludes Outside Voice findings. The `unresolved` and `critical_gaps` counts include all
remaining decisions and gaps, including those raised by Outside Voice; neither is capped by main
`issues_found`. All counts are non-negative integers. Accepted plus deferred scope cannot exceed proposed scope, and `HOLD_SCOPE`
plus `SCOPE_REDUCTION` require all three scope counts to be zero.

TypeScript validates the selected `PLAN_FILE`, derives `type`, `plan`, `phase`, `status`,
`ts`, and `commit`, then atomically writes the main `plan-review` record and optional Plan-bound
`outside-voice` record in one transaction and returns the saved records; retain the actual success result.
Main status is `clean` only when both `unresolved` and
`critical_gaps` are zero; otherwise it is `issues_open`. Outside Voice status is `clean` when
`findings` is zero and `issues_found` otherwise. Standalone records never carry `via`, and
`source:"unavailable"` is never persisted.

An exact retry with the same Plan, commit, and semantic values reuses only the latest valid record within the last seven days for each review type and phase
in that Plan's history, and only when it belongs to the current branch. Otherwise publish a new record,
even when older history matches. Any invalid main or Outside Voice value
rejects the whole batch before publication. Readback covers every requested row in the batch;
an older matching row on the branch alone does not confirm reuse.

If a write fails, report the actual error and retain the input. If the diagnostic establishes that
nothing was saved, say that this write did not save a record and skip the readback. Do not resend input the writer rejected as invalid.

If saving is uncertain, use `read --branch` on the original branch. Match the Plan, commit at the time
of the write, type, phase if present, and complete semantic values.
For an ordinary append, an older matching row alone does not confirm this write.
If the complete result is confirmed saved, use those records and continue without another write.
If reading fails, report the read error as well. If the original branch or the outcome of this write is unclear,
report saving as unconfirmed and pause only the steps that need this result. Keep earlier successful writes.

Retry at most once, using the same valid input for the original Plan, branch, and commit, and only if the write was not saved and could now succeed. If the retry fails, apply the same readback rules; never write a third time. If the record is still missing, leave its dependent steps paused.

Downstream
consumers use the Ledger rather than the Plan report to determine whether Plan Review ran.

After successful Ledger publication, execute the Plan Review direction summary defined under Capture Decisions, separately from earlier durable decisions. Use the actual mode, accepted scope, verdict and alternatives compared.

## Review Status

After writing the current review record, generate the Dashboard and Review Report together. If the host and the external agent both reviewed the Plan and both sets of findings are visible in this session,
compare them and set `CROSS_MODEL` to one line describing the overlap or stating that there is none.
Otherwise, leave it empty. TypeScript prints it as the report's CROSS-MODEL
line before VERDICT; the Dashboard does not show it. Pass each open decision verbatim as a separate single-line argument.
For example, use `--unresolved "$OPEN_ITEM"` with the text stored in `OPEN_ITEM`. Add one such argument per item
before `|| exit $?`; omit the option when nothing is open. TypeScript lists these items in the report's final unresolved-decisions status
together with the unresolved count from the other review types; the Dashboard does not show them.

```bash
: "${PLAN_FILE:?set PLAN_FILE to the selected durable Plan reference}"
bun "${PARAX_ROOT}/bin/parax-review-log.ts" render-report "$PLAN_FILE" --review plan-review \
  --cross-model "${CROSS_MODEL:-}" || exit $?
```

Retain the complete returned object as `REVIEW_OUTPUT`. Its closed shape is
`{"dashboard":"<complete generated text>","reportPath":"<exact managed report path>"}`.
Display `REVIEW_OUTPUT.dashboard` verbatim before the Plan File Review Report step publishes
`REVIEW_OUTPUT.reportPath`. Both outputs come from one strict Ledger read and share the same fresh Plan-bound records;
the Report also includes fresh branch-scoped external review evidence. The Outside Voice row includes the recorded source and any known host and agent. The returned path is the atomic write receipt for the temporary report. A failure stops both outputs; never use a partial result. If the inputs change, regenerate
using the current exact Plan and review inputs.

TypeScript strictly reads the Review Ledger for this exact Plan, filters out records older than seven days, renders the five-column Dashboard with the effective `skip_eng_review` value, and writes the report file. Audit-only records (`autoplan-voices`, `design-outside-voices`) do not feed the Dashboard, Report, or gates. Do not query the database directly, calculate counts, shell out for another HEAD, or rebuild the Dashboard in model output.

An empty history is valid when this Plan has no records. A malformed, ambiguous, or unreadable Ledger is a
hard failure: STOP and report the concrete error. On any non-zero exit, STOP and report the original command error. Never turn malformed history into an empty table.

## Plan File Review Report

After displaying the Dashboard from `REVIEW_OUTPUT`, publish the already generated body at
`REVIEW_OUTPUT.reportPath`. Do not read the Ledger again or regenerate the report. Do not calculate
values or rewrite the generated Markdown.

TypeScript renders the full report table (including branch-scoped external review and Plan-scoped planning Outside Voice), VERDICT, MODE, SCOPE, optional agent summary and CROSS-MODEL lines, and the final unresolved-decisions status using the strict Ledger read and the inputs from this review.

The external review row and summary use the recorded agent (Codex if missing) and omit an unknown host.

Set `REVIEW_REPORT_TEMP` to the exact `REVIEW_OUTPUT.reportPath`, then prepare a new complete revision:

```bash
: "${PLAN_FILE:?set PLAN_FILE to the selected durable Plan reference}"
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
independent CASE link in its Findings cell, labeled with its Plan key. The link alone is not review or implementation evidence.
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

### Next review choice

Managed single-stage: skip this choice and all next-skill dispatch. After the applicable closing checks, return the publication receipt and current `ui` to the parent.

Standalone: use the Dashboard for this exact Plan. When UI is in scope, recommend `/parax:plan-design-review` first; for Reduction do not recommend a full design review. If confirmed cuts affect Approved Mockups, offer `/parax:plan-design-review` to update those existing references only; pass the confirmed cancellations and leave design nodes intact here. For UI work remind the user to run `/parax:design-review` on the actual pages after implementation.

Offer optional `/parax:plan-case-review` for BDD behavior cases used by implementation and acceptance when there is no applicable completed Case result and the user has not already decided. Honor prior choices without asking again. Cases are specifications, not executed tests. Reuse this run's `skip_eng_review` result; only when it is `false`, strongly recommend `/parax:plan-eng-review` after applicable design and optional Case (omit on `true`, and on a read error report the error and omit the recommendation while still allowing a direct engineering choice). When this run changed scope, canceled UI or changed architecture, identify affected old CASE, design findings, engineering conclusions or QA checklists for reassessment; do not rewrite them or rerun another skill automatically.

In one AskUserQuestion present only applicable choices in manual order (Design, Case, Engineering), plus finish here. Retain the selection. Finish Learning, section self-check, exit gate and any deferred TODO write first. Then load and execute only the selected complete generated Skill by the host's normal invocation or loading mechanism. Pass the exact `PLAN_FILE` and `REPORT_PLAN_SNAPSHOT` from the report publication, plus the run ID from `PHASE_TASKS_PUBLISHED` when handing directly to Case. If the user chose to stop, finish here.

_Capture learnings_: follow the preamble's Operational Self-Improvement rules and record each reusable finding that would save at least five minutes in a future session. Choose the source and confidence that fit the evidence; the values below are examples. Pass the completed record to the command as one line of JSON:

```bash
bun "${PARAX_ROOT}/bin/parax-learning.ts" log <<'JSON'
{"type":"TYPE","key":"short-key","insight":"one-line description","confidence":8,"source":"observed","skill":"plan-review","files":["path/to/file"]}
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
whether it meets the same five-minute threshold. One real insight beats ten generic notes.

### Mode depth reference

| Check | Expansion | Selective | Hold | Reduction |
|---|---|---|---|---|
| 10x check / ideal | Both | 10x as option | Optional 10x | Skip |
| Small improvements | Ask each | Offer each | Note if seen | Skip |
| Style references | Yes | Yes | Skip | Skip |
| Implementation decisions | Full | Full | Key decisions | Skip |
| Observability | Easy to operate | Easy to operate including additions | Debuggable | Detect breakage |
| Deployment | Include deploy infrastructure | Safe release and additions' risks | Safe release and rollback | Simplest release |
| Error map | Full plus chaos | Full plus chaos for additions | Full | Critical paths |
| Current Plan Direction | Write | Write | Skip | Skip |
| Follow-up stages | Plan accepted work | Plan accepted work | Note | Skip |
| Design & UX | If UI, include natural flow | If UI | If UI | Skip |
