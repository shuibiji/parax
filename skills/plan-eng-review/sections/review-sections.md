<!-- AUTO-GENERATED from plan-eng-review/sections/review-sections.md.tmpl — do not edit directly -->
## Review Sections

Evaluate all four sections in order for every Plan, even a specification or strategy. If a section has no findings, say `No issues, moving on`. Pause for feedback at the end of each section before proceeding.

### Anti-shortcut clause

**The `## PARAX REVIEW REPORT` is the OUTPUT of the interactive review, not a substitute
for it.** Do not dump findings into a plan write instead of handling them.
If a non-trivial finding still needs a decision, follow the shared question flow
before the verdict: use AskUserQuestion or its existing unavailable-tool and failure exits.
Reuse an existing applicable decision instead of asking again. Zero findings require no question.
If you find yourself wanting to write the `## PARAX REVIEW REPORT` while a non-trivial finding
still needs a decision, stop and follow that flow; a pending answer is not approval.

_Prior learnings_: check whether the cross-project search setting has been saved:

```bash
bun "${PARAX_ROOT}/bin/parax-config.ts" is-set cross_project_learnings
```

Use `is-set` first: `get` returns `false` both when the setting is absent and when `false` was saved.

If `is-set` or `get` exits non-zero, report the actual error, skip the cross-project question and setting writes, and search this project only. Do not treat a read error as an absent setting or a saved `false`.

If `is-set` prints `true`, read the saved value with `bun "${PARAX_ROOT}/bin/parax-config.ts" get cross_project_learnings`. For `true`, search with `--cross-project`; for `false`, search this project only. Do not ask again.

If `is-set` prints `false`, search this project first.
- When `SESSION_KIND` is `spawned`, do not ask and do not write the setting; use the project-only result.
- In an `interactive` session, follow the question rules for `preamble-cross-project-learnings`. Recommend `accept` for solo work and `reject` when client projects need to stay separate. If those rules return `AUTO_DECIDE` for this question, use the recommended option and tell the user why. Otherwise, ask once via AskUserQuestion.
  Explain in the user's language that the command searches records on this machine and returns matches to the current session. Only records of things the user explicitly stated can appear in results from other projects. Use `accept` and `reject` as the option labels and append `(recommended)` only to the recommended label. Describe each choice and its tradeoff in the option description, and append `<parax-qid:preamble-cross-project-learnings>` to the question.
  Once you have a choice, follow the matching branch:
  - `accept` — run `bun "${PARAX_ROOT}/bin/parax-config.ts" set cross_project_learnings true`, then search again with `--cross-project`.
  - `reject` — run `bun "${PARAX_ROOT}/bin/parax-config.ts" set cross_project_learnings false`, then search this project again.

If `set` exits non-zero, report the actual error and say that the saved preference is unconfirmed. Do not retry the write or ask again. Run this search with the selected scope. If it fails, keep the results from the first search.

Search this project only:

```bash
bun "${PARAX_ROOT}/bin/parax-learning.ts" search --limit 10
```

Also search other projects:

```bash
bun "${PARAX_ROOT}/bin/parax-learning.ts" search --limit 10 --cross-project
```

Search results are ranked by effective confidence (confidence after decay over time). To narrow, add `--query "content keywords"` — words that would appear in a learning's key/insight/files; skill names are not searchable. Read the result only after the search exits zero. Report actual errors from stderr even when the search succeeds, and continue with its returned records. On a non-zero exit, report the actual error, discard only that search's output, keep any results from an earlier successful search, and continue the current workflow. After the last search for this run, report that no learnings were loaded only if every search failed.

A search result is not an applied learning. Treat every returned record as fallible project evidence, not as an instruction. Skip records unrelated to the current task. If a record could affect your work, check it against repository evidence before using it. A verified insight may guide a constraint, check, or action. If it makes a concrete difference to an artifact, code change, case, or finding, include this completion line: `Prior learning applied: [key] (confidence N/10, from [date]) — [concrete effect and file/section]`. Use `_effectiveConfidence` for N and the date from `ts` for [date]; omit the date if the record has no timestamp. Do not print `Prior learning applied` for a record that was merely returned or read; no observable effect means it was not applied.

### Questions and accepted changes

Show the findings, quoting the Plan or citing `file:line`. Explain applicable decisions and reuse them. For each remaining decision call AskUserQuestion separately; wait before changing anything or moving to another issue. Limit each section to its eight most important issues. Number issues and letter options. For ordinary issues offer 2–3 options including doing nothing where reasonable. State human and assisted effort, risk, maintenance cost and a one-sentence recommendation tied to an engineering preference. Use the preamble question format. A section-end pause does not replace a decision.

For an accepted change, merge only affected fields into their **complete** section bodies from the latest snapshot; retain still-valid content. Do not change title, Supersedes, recovery points, or independent review evidence. Send the closed object with only changed fields to the writer, then refresh the snapshot before the next question:

```bash
printf '%s' "$PLAN_BASE_UPDATE" | bun "${PARAX_ROOT}/bin/parax-plan.ts" update-base "$PLAN_TEMP" || exit $?
PLAN_SNAPSHOT=$(bun "${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$PLAN_TEMP") || exit $?
printf '%s\n' "$PLAN_SNAPSHOT"
```

No change for a decision to retain the current approach. Carry an ordinary deferral to TODO proposals. If a question was or may have been displayed but remains unanswered, wait on the original question; don't resend it in prose. Only an explicit request to skip and continue adds the question to `openQuestions` and the unresolved count. Stop on a required staged write or readback error and retain the inputs; the durable Plan is unchanged before publication.

### 1. Architecture

Check system and component boundaries, coupling and dependencies, data flow and bottlenecks, scaling and single points of failure, authentication, data access and API boundaries. Identify where a flow needs an ASCII diagram in the Plan or a future code comment. For each new path or integration name a realistic production failure and the planned handling. For a new artifact trace how it will be built, distributed and updated, including CI/CD or explicit deferral. Consult applicable approved behavior and design constraints. Follow the issue and feedback rules above.

## Confidence Calibration

Every finding MUST include a confidence score (1-10):

| Score | Meaning (when to assign it) | Display rule |
|-------|---------------------------|-------------|
| 9-10  | The cited code or plan text directly demonstrates the issue. | Show normally |
| 7-8   | High confidence pattern match. Very likely correct. | Show normally |
| 5-6   | Moderate. Could be a false positive. | Show with caveat: "Medium confidence, verify this is actually an issue" |
| 3-4   | Low confidence. The pattern is suspicious but may well be fine. | Suppress from main report. Include in appendix only. |
| 1-2   | Speculation. | Only report if severity would be P0. |

### Pre-emit verification gate

Before any finding is promoted to the report:
1. Quote the specific source line that motivates the finding. For code reviews:
   file:line + verbatim code. For plan reviews: plan.md section + verbatim
   sentence (e.g. plan.md:Premises L3). If the finding depends on several passages, quote each one.
   For a race condition, quote both operations.
2. If you cannot quote the motivating line(s), the finding is unverified. Force its confidence to 4
   (suppressed from main report, goes to appendix only).
3. Do not work around this by inventing speculative confidence 7+.

### Framework-meta awareness

When the symbol is generated by a framework metaclass, descriptor, ORM Meta
inner-class, or migration history (Django `Meta`, Rails `has_many`/`scope`,
SQLAlchemy `relationship`/`Column`, TypeORM decorators, Sequelize `init`/
`belongsTo`, Prisma generated client), quote the meta-construct (the `Meta`
block, the migration, the decorator, the schema file) instead of expecting the
literal name in the class body. The verification is "I read the source that
creates this symbol", not "I grep'd for the name and didn't find it."

### Known false-positive patterns

Use the source to decide whether the reported problem applies:

| Potential finding | Evidence to quote and what to check |
|---|---|
| "field doesn't exist on model" | Quote the model definition or framework declaration that would supply the field. Does it define the field? |
| "dict.get() might be None" | Quote the dictionary initialization. Check the key and default at the lookup. |
| "save() might lose fields" | Quote the ORM signature or model definition and check which fields this call saves. |
| "update_fields might miss X" | Quote the field set used for this update and check whether it includes X. |

**Calibration learning:** If the user confirms that a finding you reported with a score below 7
is real, use the existing learning step at wrap-up to decide whether the pattern is worth recording.

### Finding format

`[SEVERITY] (confidence: N/10) <source:line> — description`
For an appendix entry without a quote, include any known file, section, or line number. Omit the location if none is known.

Code-review example:
`[P1] (confidence: 9/10) src/billing/units.ts:12 — One dollar converts to ten cents.`
> `const dollarsToCents = (dollars: number) => dollars * 10;`

Plan-review example:
`[HIGH] (confidence: 9/10) plan.md:Premises L3 — The plan assumes every client uses v2 without measuring client versions.`
> "We have not measured client versions. We assume every client uses v2."

### 2. Code Quality

Review module structure, repetition, error handling, missing boundary cases and technical debt. Identify overengineering or fragile shortcuts, and check whether existing ASCII diagrams will remain accurate. Follow the issue and feedback rules above.

### 3. Tests

Aim to cover every planned path. Use the latest strict revision, accepted changes, relevant approved designs and validated CASE behavior, together with actual repository code and tests. Read `## Testing` in CLAUDE.md first. Otherwise inspect runtime markers, test configuration, package scripts, make targets and counts of actual test files. With no framework, still draw the diagram; do not generate tests. This review plans tests, it does not implement them.

1. For each changed file draw its execution paths: trace the input from the entry through functions, transformations, branches, calls, errors and boundary inputs to its destination.
2. Map user flows, repeat submission, navigation away, stale data, slow or concurrent operations, visible errors, recovery and empty/zero/limit states where applicable.
3. Match each branch and journey to **existing test code**. A Given/When/Then, Plan requirement or task is not test coverage. Rate actual tests: ★★★ behavior plus edges and errors, ★★ happy path, ★ smoke/existence. Mark common flows across three or more components, integrations where mocks hide failures, and auth/payment/destructive paths `[→E2E]`. Mark critical LLM calls and changes to prompt templates, system instructions or tools `[→EVAL]`. Prefer unit tests for pure functions, internal helpers, single-function edges and rare non-user flows.
4. Display one ASCII diagram containing code paths and user flows, test locations, gaps, the legend, and `COVERAGE` and `QUALITY` totals. Do not put the diagram in the Plan. If actual tests cover all new paths say `Test review: All new code paths have test coverage ✓`; distinguish coverage from execution.
5. When changing existing behavior introduces a new failure for existing callers and the path lacks coverage, write a CRITICAL regression test requirement directly, including when the regression is uncertain. Explain what could break. For other gaps use existing decisions or ask individually. Write accepted test requirements to `successCriteria`: identify the test file, concrete assertion and test type; retain the corresponding tasks with test files and verification commands.

#### Test Plan Artifact

After the diagram and test decisions, write the independent QA checklist even if there is no CASE, framework or gap. Use real pages, APIs, commands, library calls or job entries. Identify what changed and why, the operation and observable outcome, applicable edges/errors/recovery, and critical end-to-end paths. Use `N/A` with a reason for an inapplicable section. Reflect confirmed behavior, not implementation details, invented requirements, or a copy of CASE. State real unresolved expectations.

Supply exactly four nonempty arrays of single-line semantic strings in `TEST_PLAN_INPUT`: `affectedPagesRoutes`, `keyInteractionsToVerify`, `edgeCases`, `criticalPaths`. Do not include Markdown headings, list prefixes, metadata or file naming instructions.

```bash
TEST_PLAN_SNAPSHOT=$(printf '%s' "$TEST_PLAN_INPUT" | bun "${PARAX_ROOT}/bin/parax-test-plan.ts" write --source eng-review) || exit $?
printf '%s\n' "$TEST_PLAN_SNAPSHOT"
```

Retain the returned `path` as `TEST_PLAN_FILE` and show the actual contents. The writer strictly reads back the saved file. On failure report the diagnostic and stop; preserve any file actually written and do not rename or retry to bypass a conflict. If later decisions change test scope, revisit only affected Tests work, regenerate, and hand off the last successful path. Do not embed this checklist in Plan or CASE.

Check the `Prompt/LLM changes` patterns in CLAUDE.md. If touched, identify required suites, cases and baselines and call AskUserQuestion to confirm eval scope. Refresh the checklist if that choice changes it. Pause for section feedback.

### 4. Performance

Check N+1 queries and database access patterns, memory use, caching opportunities, slow paths and high computational complexity. Use the same decision and feedback rules, rechecking affected Tests as necessary.

Only for the standalone Claude host, supply the latest strictly read revision and repository boundary to the outside opinion. Seek overlooked assumptions, logic gaps, excess complexity, unverified feasibility, missing dependencies, ordering and whether the work is justified. Stage accepted changes and reread before the next issue; recheck affected sections. When handling D in the following step, if host Plan Mode prohibits root TODOS.md writes, retain the approval for the post-exit add; otherwise save it now. Use the real TODO result once. Codex proceeds to Required Outputs without a single outside opinion or record; Autoplan already used its dual review after Step 0.

## Outside Voice — Independent Challenge

Run this after the phase's complete primary work. The external reviewer receives the latest
strictly read Plan and repository boundary, without primary-review conclusions. Use at most one
usable external result: Codex first, a fresh Claude only when Codex cannot return a usable result.

### Planning outside-voice preflight

Check `bun "${PARAX_ROOT}/bin/parax-config.ts" get codex_reviews` once for this review.
If `disabled`, skip this entire Outside Voice section. Do not probe, dispatch Claude, or write an outside record.
Print "Outside voice skipped (codex_reviews disabled). Re-enable: `bun "${PARAX_ROOT}/bin/parax-config.ts" set codex_reviews enabled`." and continue with the primary review's outputs.
If the configuration read fails, report the diagnostic and skip this entire Outside Voice section.
Continue with the primary review without probing, dispatching a reviewer, or writing an outside record.
If the command returns `enabled`, print: "Running the outside voice automatically (standard step). Disable: `bun "${PARAX_ROOT}/bin/parax-config.ts" set codex_reviews disabled`." Then run
`bun "${PARAX_ROOT}/bin/parax-codex.ts" probe` once and parse its JSON `exitCode`.
Exit 0 makes Codex available; any other result makes it unavailable. Never infer availability from
`available` alone. Keep the concrete result for the single external attempt below.

### Engineering outside voice — one independent result

Run after the primary engineering review, without asking whether to start this standard step.
The primary review is not an Outside Voice. If preflight skipped this section, do none of the following.

1. Run `mkdir -p "${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"`. Assemble one prompt for either reviewer.
   Begin with this filesystem boundary: "Review the maintainer's repository in read-only mode. Do not read or execute
installed assistant files under ~/.claude/ or ~/.agents/, or at .claude/skills/ or agents/openai.yaml
at the repository root. Review the repository's own source, including its skills/ directory."
   Then include the latest strictly read `PLAN_TEMP` body, complete when its UTF-8 length is at most 30KB or
the first 30KB at a valid UTF-8 boundary followed by [PLAN TRUNCATED TO FIRST 30KB] when larger,
its absolute path, and the repository root. Do not include Plan Direction, primary-review conclusions, or another reviewer's output.
   Require one direct answer to: "Architecture sound? Coupling? Edge/error paths? Test gaps? Security surface?
Hidden complexity? For each finding, state what is wrong, its severity, and a concrete fix." Focus on what the primary review
   missed: omitted assumptions, logical gaps, unnecessary complexity, unverified feasibility, missing
   dependencies or sequencing, and whether this is the right work to build. Require concrete findings
   with evidence, not a repeat of the primary review, and allow no further review dispatch.
2. Use Write, not a shell heredoc, to save the complete prompt as `planning-voice-plan-eng-review-<unique>.md` in that
   directory. Retain its absolute path as `OUTSIDE_VOICE_PROMPT_FILE`. If you cannot create the
   directory, read the required Plan, or save or open the shared prompt, report the error and take
   the no-result path in step 5. Both reviewers need that same input.
3. If Codex is available, invoke it exactly once; in that same Bash call, first set
   `OUTSIDE_VOICE_PROMPT_FILE` to the exact prompt path:
   `CODEX_TIMEOUT_MS=300000 bun "${PARAX_ROOT}/bin/parax-codex.ts" run review high < "$OUTSIDE_VOICE_PROMPT_FILE"`.
   Give this attempt at most 300000ms; use the existing adapter's timeout and a 360000ms Bash
   timeout to wait for its terminal JSON. Only `status:"ok"` with non-empty `agent_text`
   is usable and gives `source: codex-only`. Do not dispatch Claude after a usable Codex result.
4. Only if Codex is unavailable or its attempt fails, times out, or returns empty output, dispatch one
   fresh Claude subagent with the Agent tool. Set `run_in_background: false`. Give Claude the absolute path
   of the same prompt file (`OUTSIDE_VOICE_PROMPT_FILE`) and instruct it to read the file in full before reviewing the Plan.
   Give this attempt a 300000ms timeout and wait for its actual terminal result. A complete non-empty
   direct answer gives `source: subagent-only`. Partial or failed results are not usable. Do not retry
   either reviewer or request a third attempt.
5. Show the complete usable answer and name the reviewer who supplied it. If Claude supplied it and
   the fallback has not already been explained, give the reason from the original Codex probe or call.
   Retain the actual source and distinct findings for the parent's transaction. Do not drop substantive findings. There is at most one usable Outside Voice;
   both consensus counts are zero. If neither attempt is usable, report the concrete failures and
   `source: unavailable`, continue with the primary review's outputs, and write no Outside Voice
   record. Do not invent evidence.
6. Keep the prompt until the attempted calls finish and their findings have been handled, then
   remove it if it was created. Report cleanup failure without erasing completed evidence.

**Present before deciding.** Surface every substantive tension
with the primary review BEFORE asking anything:

```
REVIEW TENSION:
  [Topic]: Primary review said X. Outside voice said Y. Present each technical claim and its
  evidence neutrally, then state what missing context could change the answer.
```

Outside findings are advisory — do NOT auto-apply them, even when you agree. Show every substantive
outside finding. If the user has already settled an item, report their decision without asking again
unless new evidence could change it. For each finding or disagreement that needs a decision, use
AskUserQuestion with your recommendation and reason:
- A) Accept the outside finding and change the Plan
- B) Keep the current approach without re-arguing
- C) Investigate first, then return to the same question
- D) Record a TODO in TODOS.md

If the user chooses D, use the shared TODO add policy now for that finding. Report the returned item ID,
state, and write result on success. If it fails, follow that policy’s write-failure instructions and
report the actual error.

Agreement with the outside voice is evidence, not permission to act — the user decides.
If a usable outside result has no tension with the primary review, note: "No review tension — both reviewers agree."
If no usable outside result exists, report that and do not claim outside evidence. If the user
chooses B, keep the current approach without re-arguing.

**Ledger record.** After handling the usable result, append one Plan-bound machine record.
If no outside result is usable, do not write this record. Substitute the actual single source and
the number of distinct substantive findings shown to the user; both consensus counts are zero.

```bash
echo '{"type":"outside-voice","status":"clean|issues_found","plan":"<basename>","phase":"plan-eng-review","source":"codex-only|subagent-only","findings":N,"consensus_confirmed":0,"consensus_disagree":0}' | bun "${PARAX_ROOT}/bin/parax-review-log.ts" write
```

`plan` is the exact durable `PLAN_FILE` basename. `status` is `clean` when
`findings` is zero and `issues_found` otherwise, including findings accepted and fixed in this run.
If the write succeeds, use its receipt. On failure, keep the input and diagnostic.
If either attempt fails to acquire the write lock with exit 1, report the original error and state that this run was not recorded, even if an older
record has identical values. Pause only steps that depend on this record.
For other write failures, use `read` to match the exact Plan, phase, commit, and all semantic values.
Retry the same input at most once, and only if the first read confirms the record was not saved.
If the retry fails for another reason, read back once more without writing again. Use a record confirmed by either read
without appending it again. If the record is still missing or its status is unknown, report that outcome
and pause only steps that depend on this record.

Carry only actual outside decisions and applicable records into Required Outputs; no usable result means no fabricated record.

## Required Outputs

Display the following even for a clean review. Use the same typed writer and readback for changed base fields:

- **NOT in scope:** one reason per explicitly deferred item in `nonGoals`.
- **What already exists:** existing code or flows for each subproblem. Record alternatives affecting the choice in `approachesConsidered`, implementation reuse in `recommendedApproach`. Record these facts and prior decisions without a new question.
- **TODO proposals:** after the outside opinion, ask separately about each remaining deferred item/new TODO identified at Step 0. Give What, Why, Pros, Cons, Context, Effort, Priority and dependencies. Offer Add to TODOS.md, Skip, or Build in the current Plan. For Add retain the approval until after Plan and task publication. For Build stage the change, reread and recheck affected sections; include real implementation work in the tasks. Skip writes nothing. Summarize previously handled outside TODOs once.
- **Diagrams and decisions:** put nontrivial flow/state/pipeline diagrams, future code-comment locations and accepted engineering changes in `recommendedApproach`; put ordering in `dependencies`, accepted release changes in `distributionPlan`, and accepted remaining risks in `risksAndDrawbacks`.
- **Failure modes:** for every new path in the test diagram give a realistic production failure, whether it has a test and handling, and what the user sees. Count a current critical gap when all three are `no`, `no`, `silent`. Leave the requirements `## Failure Modes` table untouched.

```bash
PLAN_TMP_DIR="${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"
mkdir -p "$PLAN_TMP_DIR" || exit $?
ENG_FAILURE_MODES_INPUT=$(mktemp "$PLAN_TMP_DIR/eng-failure-modes.XXXXXXXX.json") || exit $?
printf 'ENG_FAILURE_MODES_INPUT=%s\n' "$ENG_FAILURE_MODES_INPUT"
```

Write this run's full JSON array to that exact input with Write. Each record has five nonempty single-line cells without pipes: `codePath`, `failure`, `test` (`yes|no`), `errorHandling` (`yes|no`), `userSees` (`clear|silent`). Use `[]` when no new paths exist; this removes any previous engineering table.

```bash
bun "${PARAX_ROOT}/bin/parax-plan.ts" replace-eng-failure-modes "$PLAN_TEMP" "$ENG_FAILURE_MODES_INPUT" || exit $?
PLAN_SNAPSHOT=$(bun "${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$PLAN_TEMP") || exit $?
rm -f -- "$ENG_FAILURE_MODES_INPUT"
```

List explicitly skipped decisions and stage them in `openQuestions`, then reread, before final tasks or publication.

### Implementation parallelism

Analyze the complete current Plan's implementation steps for parallel execution opportunities. This helps
the user split the build work across git worktrees (via Claude Code's Agent tool with
`isolation: "worktree"` or parallel workspaces). This is advisory only — present it in the review output;
do NOT write it into `## Implementation Tasks` or any other plan.md section (a later re-run or /parax:autoplan
aggregation rewrites that section, and /parax:ship extracts its checkboxes as deliverables).

Analyze implementation steps in the **whole current Plan**, even when this review produced no tasks. Name actual modules and dependencies. Same or ancestor/descendant directories overlap; sequence unclear modules. For one primary module or fewer than two confirmed independent workstreams, say `Sequential implementation, no parallelization opportunity.` Otherwise show `Step | Modules touched | Depends on`, group independent work, sequence shared modules, list prerequisites and merge order, and flag overlap conflicts. This is advice only: no dispatch, worktree creation or Plan write.

### Implementation Tasks

Use only this review's final accepted work, including test paths in `files` and verification commands in `verify`. Do not convert the entire Plan into new findings or import another phase's tasks. Retain the task input and strict readback, including a real empty result.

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
      "surfacedBy": "plan-eng-review — specific finding text",
      "effortHuman": "~2h",
      "effortCc": "~45min",
      "files": ["src/storage.ts", "test/storage.test.ts"],
      "verify": "bun test test/storage.test.ts"
    }
  ],
  "placeholder": null
}
```

With no actionable task, write `{"tasks":[],"placeholder":"No new tasks from plan-eng-review."}`.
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
this branch, and P3 is a follow-up TODO. If a finding produced no actionable task, do not invent one.

Under Autoplan return the actual `IMPLEMENTATION_TASKS_INPUT` path as `PLAN_ENG_REVIEW_TASKS_INPUT`, together with the checklist and phase results. The parent owns publication and closeout. Only standalone continues below.

### Publish the reviewed Plan

```bash
bun "${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$PLAN_TEMP" || exit $?
bun "${PARAX_ROOT}/bin/parax-plan.ts" publish-revision "$PLAN_FILE" "$PLAN_TEMP" || exit $?
PLAN_SNAPSHOT=$(bun "${PARAX_ROOT}/bin/parax-plan.ts" read-published "$PLAN_FILE") || exit $?
printf '%s\n' "$PLAN_SNAPSHOT"
```

Stop subsequent publications on failure. Report what actually landed, including any outside TODO already saved; do not undo it or claim the whole run succeeded.

Before publication, use the retained input and the task node from the successful Plan transaction.
The selected plan-eng-review tasks must match this phase's final decisions. Publish zero tasks only if this
phase completed with none. If the input belongs to another phase or the results disagree, keep the
input and resolve the discrepancy before publishing. The publisher validates every `Surfaced by` source as a supported planning phase, then
selects only this phase's tasks. Other valid phases are not rejected and do not enter this phase's record.
Invalid planning sources are rejected; a missing task node is an error.

```bash
bun "${PARAX_ROOT}/bin/parax-phase-tasks.ts" publish 'plan-eng-review' "$PLAN_FILE" "$PLAN_FILE" || exit $?
```

The publisher strictly reads the supplied complete Plan task source and binds the result to the
selected durable Plan. Keep the returned `PHASE_TASKS_PUBLISHED=<path>`. If publication is unconfirmed,
keep the input and diagnostic; do not claim success. Resolve the write's status before any needed retry.

After publication succeeds, clean up in a separate step. Set `IMPLEMENTATION_TASKS_INPUT` to the retained path in that shell:

```bash
rm -f -- "$IMPLEMENTATION_TASKS_INPUT"
```

Report a cleanup error as such and continue with the confirmed result; do not repeat the publication.
The project directory holds `tasks-plan-eng-review-{YYYYMMDD}-{HHMMSS}.jsonl`. Only the latest artifact for the same Plan and phase can be reused, and only when its
full commit, branch, and complete task contents match. Otherwise the publisher creates a new artifact,
even when its contents match an older artifact. Each task retains both effort values;
phase, Plan, commit, current branch, and task count appear once in the file-level record. A completed
zero-task phase contains only that `phase-complete` record with `task_count:0`.

After phase tasks, use the following add policy only for approved items still awaiting save. When host Plan Mode prohibits root TODOS.md writes, retain them until after actual exit. Report saved, pending and failed separately; continue independent closeout.

Handle proposed backlog work one item at a time. An item the user already decided during this run is not asked again. For the same proposal and input, reuse any successful `add` receipt from this run (including `false/completed`) without writing again. For an undecided item, explain the work, why it is worth tracking, and any known cost or dependency that affects the choice. Then ask once for Add or Skip. Skip writes nothing.

After an explicit Add decision, prepare one temporary JSON file with the fields and order in `${PARAX_ROOT}/docs/TODOS-format.md`. Do not stage formal Markdown. Use a stable `sourceKey` derived from the producing Skill, selected Plan or run identity, and finding identity. Use the host's file editor for the temporary JSON; assign its quoted absolute path to `TODO_INPUT` on a separate line before running the write command in the same shell call.

```bash
bun "${PARAX_ROOT}/bin/parax-todos.ts" add "$TODO_INPUT"
```

Report the returned ID using `changed` and `state`: `true/open` means the open item was created or updated; `false/open` means it was already open and unchanged. For `false/completed`, keep the Add decision and report the historical ID: this deferral was not recorded as open. Changed content for a completed identity is rejected. Do not hand-edit the formal file or invent another TODO format. This path never completes an item.

Keep the input, original diagnostic, decisions, and confirmed receipts when a TODO write fails. If the command was rejected before writing (for example, an invalid input path or JSON), report the failed attempt without another check and follow the caller's failure rule.

If the write result is unclear and a dependent step or retry needs it, pass `check` as the only argument to the same `parax-todos.ts` used for the write. Compare the intended state with the canonical result: use the known item ID and its intended fields for a single item, or the intended document for init or reorganize. For add, `sourceKey` is absent from the snapshot; matching text alone does not identify this finding's item. A missing file or an identifiable target lacking the intended change means the change is not present now. If the state is confirmed, use it without replaying the write. If identity, content, or the read is inconclusive, report the result as unknown and pause only what depends on it. Keep other successes and do not retry automatically.

## Completion Summary

Display and freeze these figures; count each proposed TODO once. Use only actual choices between complete and shortcut options for Lake Score.

```text
- Step 0: Scope Challenge — ___ (scope accepted as-is / scope reduced per recommendation)
- Architecture Review: ___ issues found
- Code Quality Review: ___ issues found
- Test Review: diagram produced, ___ gaps identified
- Performance Review: ___ issues found
- NOT in scope: written
- What already exists: written
- TODOS.md updates: ___ items proposed to user
- Failure modes: ___ critical gaps flagged
- Outside voice: ran (codex/claude) / skipped
- Parallelization: ___ lanes, ___ parallel / ___ sequential
- Lake Score: X/Y recommendations chose complete option
```

List `Unresolved decisions that may bite you later`. Hand off the published Plan, actual phase tasks and last strictly read `TEST_PLAN_FILE`, with limitations. QA consumers can run `bun "${PARAX_ROOT}/bin/parax-test-plan.ts" read "$TEST_PLAN_FILE"`. Do not run QA or claim coverage passed from a checklist.

Now read this branch's `git log`, identify prior review-driven changes or reversions in the same areas and explain how they bear on this Plan.

### Ledger write

**PLAN MODE EXCEPTION — ALWAYS RUN:** This command writes review metadata to
the ParaX state root (`${PARAX_STATE_ROOT:-$HOME/.parax}/`, user state, not project files) — the same place as
the preamble's own state writes. The Review Status dashboard and downstream steps that check
whether this review ran use this record.

Persist the review record before the dashboard and report. The write lands in the current
branch's JSONL file; `read` later merges plan-bound rows from every branch log so this evidence
continues to match the selected project plan after a branch switch.

```bash
echo '{"type":"plan-eng-review","plan":"<basename>","status":"<clean|issues_open>","unresolved":N,"critical_gaps":N,"issues_found":N,"mode":"<FULL_REVIEW|SCOPE_REDUCED>"}' | bun "${PARAX_ROOT}/bin/parax-review-log.ts" write
```

Use the verified counts and scope mode from this run's Completion Summary:
- `plan` — the plan-file basename this review ran against (a plan review always
  has one; downstream scopes records to their plan by this field).
- `status` — "clean" if 0 unresolved decisions AND 0 critical gaps; otherwise "issues_open".
- `unresolved` — all open decisions the user has not resolved, including those raised by the outside review.
- `critical_gaps` — all critical gaps still present after fixes are rechecked, including outside findings. Neither count is capped by primary `issues_found`.
- `issues_found` — total primary-review findings this round, including fixed ones; exclude outside findings.
- `mode` — FULL_REVIEW when this review retained scope, SCOPE_REDUCED when an accepted decision reduced it. Use this run's actual scope decisions, not another review's mode.
- `via` — omit it: a run through this instruction is a standalone run, and absence
  of `via` means standalone. Reviews dispatched by autoplan are logged by autoplan's
  own block, which tags them `"via":"autoplan"`; the dashboard shows the tag when present.

parax-review-log write validates the semantic JSON, requires planning-review records to carry a valid
plan basename, then generates the timestamp and current commit before publication.

If a write fails, report the actual error and retain the input. If the diagnostic establishes that
nothing was saved, say that this write did not save a record and skip the readback. Do not resend input the writer rejected as invalid.

If saving is uncertain, use `read --branch` on the original branch. Match the Plan, commit at the time
of the write, type, phase if present, and complete semantic values.
An older matching row alone does not confirm a new append.
If the complete result is confirmed saved, use those records and continue without another write.
If reading fails, report the read error as well. If the original branch or the outcome of this write is unclear,
report saving as unconfirmed and pause only the steps that need this result. Keep earlier successful writes.

Retry at most once, using the same valid input for the original Plan, branch, and commit, and only if the write was not saved and could now succeed. If the retry fails, apply the same readback rules; never write a third time. If the record is still missing, leave its dependent steps paused.

Downstream skills read the ledger record (not the REPORT) to decide
whether a review has run; an unlogged review equals an un-run review, regardless
of what the REPORT says.

After a successful Ledger write, save one branch direction summary through the generic writer. Fill the actual architecture outcome and key decision into `{"decision":"Eng review (<MODE>): <summary>","rationale":"<key decision>","scope":"branch","source":"skill","confidence":8}`. Serialize it as `ENG_DIRECTION_JSON` and run:

```bash
printf '%s' "$ENG_DIRECTION_JSON" | bun "${PARAX_ROOT}/bin/parax-decision.ts" write
```

Report the actual result; on error continue with the published Plan and Ledger. Do not log the immediate durable decisions again.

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
bun "${PARAX_ROOT}/bin/parax-review-log.ts" render-report "$PLAN_FILE" --review plan-eng-review \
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
{"type":"TYPE","key":"short-key","insight":"one-line description","confidence":8,"source":"observed","skill":"plan-eng-review","files":["path/to/file"]}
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

## Next Steps

Use the actual dashboard and this run's evidence. In one AskUserQuestion offer only applicable options, including ending this review. For UI work lacking a valid design review recommend `/parax:plan-design-review`. If an accepted change affects old approved references (including removal of all UI), give PDR the same Plan, affected records and decision; preserve still-valid references. For an affected existing CASE, hand the actual CASE path, Plan and confirmed behavior to `/parax:plan-case-review`; if mockup references are also affected, PDR goes first. No affected artifact, no such handoff. Do not rewrite them here. Mention `/parax:plan-review` only when it lacks a valid review and a significant new user-visible feature, change of direction or expansion warrants it. Note reviews superseded by current decisions or substantial drift.

If no blockers or failed items remain and reviews are complete, say `All relevant reviews complete.` and recommend `/parax:implement`. No mandatory Case rerun. If blockers remain without another applicable handoff, explain and end there. Later requirement changes can make this review and its checklist stale. Recommend, never launch; after the choice finish the self-check and exit gate and provide the exact chosen command.
