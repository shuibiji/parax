<!-- AUTO-GENERATED from plan-eng-review/sections/review-sections.md.tmpl — do not edit directly -->
## Step 1 — Technical Review of the Plan

These six dimensions clarify HOW to build the plan, so a developer can start coding without
inventing the design. No new diff exists yet, so cite current repository source where the
plan touches it, and reason about the proposed approach where it does not. The dimensions are the
same for every plan; the nature of the work only shifts WHERE you press hardest — a bug fix
leans on ④ + ⑤ (regression), a restructuring on ④ (blast radius / compatibility), a new
capability on ① + ② — it never changes what makes a verdict FAIL.

**Copy this checklist into your response. Tick each box as you finish.** You MUST NOT move to
the verdict with any box unticked. A section with genuinely zero findings still MUST be evaluated
— say "No issues, moving on"; an empty box is never a pass.

### Anti-shortcut clause

**The `## PARAX REVIEW REPORT` is the OUTPUT of the interactive review, not a substitute
for it.** Do not dump findings into a plan write instead of handling them.
If a non-trivial finding still needs a decision, follow the shared question flow
before the verdict: use AskUserQuestion or its existing unavailable-tool and failure exits.
Reuse an existing applicable decision instead of asking again. Zero findings require no question.
If you find yourself wanting to write the `## PARAX REVIEW REPORT` while a non-trivial finding
still needs a decision, stop and follow that flow; a pending answer is not approval.

### ① Executable for a developer
- [ ] The plan says enough for someone else to build it: which behaviour changes, which
  existing code it touches, and what "done" looks like. Prose is fine — do NOT pin down
  interface shapes, return values or data formats here. Those are implementation decisions
  the code and its tests make; pinning them at plan time decides them for the implementer
  on the strength of a guess, and they differ per project.

### ② How to build it + reuse
- [ ] Which modules/layers the change lives in, and the implementation path through them.
- Reuse first: what existing code/stack already solves part of this? The plan MUST reuse it
  rather than rebuild a parallel one — name the existing symbol/file it should lean on. A plan
  that reinvents something the codebase already has is a finding.
- [ ] **Project rules compliance:** the plan's approach complies with the project's own
  stated rules (CLAUDE.md, declared conventions). A step that violates a stated red line
  is a **CRITICAL** finding — quote the exact rule it breaks (file + line).

### ③ Dependencies & unknowns
- [ ] If plan.md has `## Dependencies` / `## Open Questions` sections, walk them item by item;
  otherwise inspect the plan body for dependencies and unresolved decisions wherever they are
  stated. Tag each: **resolved** (no action) · **spike** (must investigate before coding) ·
  **deferred** (known, non-blocking, recorded). A blocking, still-unresolved item is a finding —
  you cannot start coding on an open blocker. A missing heading is not itself a finding; an
  undisclosed dependency or unresolved blocker is.

### ④ Impact & failure modes
- [ ] **Blast radius:** which callers/modules the change affects;
  is it backward-compatible, or does it break a contract existing callers depend on?
- [ ] **Failure modes:** for each new codepath, one realistic production failure (timeout, nil
  ref, race, stale data) and whether (1) a test covers it, (2) error handling exists, (3) the
  user sees a clear error or a silent failure. No test AND no error handling AND silent →
  flag as a **critical gap**.
- [ ] **Performance & scale:** does the change sit on a hot path? Any operation that grows
  with data size or call volume — name the bound. A "no perf impact" claim must point at
  the plan line it rests on; if the plan leaves a hot-path or growth question unstated,
  cite the approach step that omits it — the omission is the finding.

### ⑤ Test strategy
- [ ] For each success criterion in plan.md: name the command that will prove it, taken from the
  project's build config — never invented from memory. Identify coverage gaps the plan misses.
- [ ] **Regression rule (mandatory).** If the plan changes existing behaviour and the change
  could break a path existing callers rely on, the plan MUST include a regression test as a
  critical requirement, not an option. A regression is: the plan changes existing behaviour, the
  current suite doesn't cover the changed path, and the change adds a new failure mode for
  existing callers. When unsure, require the test anyway. (This flags a missing test in the
  PLAN; /review later confirms the test exists in the diff.)

### ⑥ Complexity brake
- [ ] Is the slice too big to build safely? Smell test: it touches a large number of modules,
  introduces several new abstractions, or cannot be expressed as a small set of case.
  **Before judging, state the three counts you actually observed**, each with the plan text
  it came from: `modules touched: N`, `new abstractions: N`, `cases needed: N`. A verdict
  without those numbers is not auditable — no later reader can tell whether "a large number"
  meant 4 or 40, and this gate decides whether implementation tasks are emitted at all.
- Too big → this is a **scope error, not an acceptable risk**: do NOT emit implementation
  tasks for the oversized plan (tasks for the complexity finding itself make no sense —
  the fix is narrowing the scope). Other findings' tasks are still emitted normally.
  Do NOT waive this. FAIL — narrow `## Narrowest Wedge` directly in plan.md. Decomposition
  belongs to the Plan's scope and to plan-case-review, never here.

**For each issue found in any dimension, call AskUserQuestion individually — one issue per
call.** Present 2-3 options (include "do nothing" where reasonable), state your recommendation
with a one-line reason, and **STOP**: do NOT proceed to the next dimension or assign a verdict
until the user responds. plan.md is the living design doc — you are surfacing issues for the verdict, not
patching the plan; a confirmed design hole should be fixed directly in plan.md, not patched around
here. An "obvious fix" is still an issue and still needs explicit approval.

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

### Required outputs
- **NOT in scope** — work considered and explicitly deferred, one-line rationale each.
- **What already exists** — existing code/flows that already partially solve sub-problems
  here, and whether the plan reuses them or needlessly rebuilds them.
- **Diagrams** — the plan should use ASCII diagrams for any non-trivial data flow / state
  machine / pipeline; name the implementation files that should carry inline diagram comments.
- **Failure modes** — the per-codepath failure table composed in dimension ④ (one realistic
  failure each; no-test-AND-no-handling-AND-silent → **critical gap**). Written to plan body
  as `## Failure Modes` in Step 5.1.

---

## Step 2 — Evidence Rules

### MUST cite file:line

Every finding MUST cite a specific source location:

1. **Plan document findings:** cite the exact sentence from plan.md.
2. **Code findings:** cite file:line (e.g., `src/services/user_service.rb:78`).
3. **Adversarial review Recommendation:** MUST name the specific finding location
   (e.g., "the unbounded retry at queue.ts:78").

### Evidence quality spectrum

- **Confirmed:** file:line verified by reading the code.
- **Inferred:** pattern detected by grep/scan, not verified by reading.
  Mark with 🟡 and state what would confirm.
- **Partial:** caller or dependency evidence is incomplete. Mark with 🟡 and state the
  missing evidence; text search may miss dynamic dispatch.

### Suppression rule

- "Looks fine" is NOT a finding — it is a skipped evaluation.
- Confidence < 5 → suppress to appendix only.
- Confidence 1-2 → suppress entirely (from checklist merge rules).

---

## Step 3 — Finding Format Specifications

These formats are CONSUMER-SPECIFIC, not alternative versions of the same thing:
- **Step 1 format** (`[SEVERITY] (confidence) file:line — description`): the human-readable
  finding in the review narrative.
- **JSON schema** (`severity: CRITICAL|INFORMATIONAL`): the machine-readable format for
  checklist subagent output and task JSONL emit. Map P0→CRITICAL, P1-P3→INFORMATIONAL.
- **Step 5.2 task format** (`T1 (P1)`): the aggregated task list
  for plan.md `## Implementation Tasks`.

### JSON finding schema (checklist subagent output)

```json
{
  "severity": "CRITICAL|INFORMATIONAL",
  "confidence": 7,
  "path": "src/services/user.rb",
  "line": 42,
  "category": "N+1 query",
  "summary": "Unscoped eager-load in UserService.list",
  "fix": "Add .includes(:posts) before the map",
  "checklist": "performance",
  "evidence": "The map call at line 47 triggers N queries",
  "test_stub": "it 'does not emit N queries' do ... end"
}
```

Required: severity, confidence, path, category, summary, checklist.
Optional: line, fix, evidence, test_stub.

### Display format

```
[SEVERITY] (confidence: N/10, checklist: name) path:line — summary
  Fix: recommended fix
  [If MULTI-CHECKLIST CONFIRMED: show confirmation note]
```

For findings from the 6-dimension audit (Step 1):
```
[SEVERITY] (confidence: N/10) <dimension> — <description>
Plan: "<exact sentence>" | Code: `file:line`
```

---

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

---

## Step 4 — Verdict Gate

**BLOCKING: You MUST pass this gate before writing the `## PARAX REVIEW REPORT`.**

- [ ] ALL 6 dimensions ticked → proceed
- [ ] Failure Modes table composed AND complete → proceed (compose it during
    Step 1 dimension ④; the gate verifies it was done, Step 5.2 writes it to plan.md)
- [ ] Data Flow ASCII diagram present when the plan introduces a non-trivial flow → proceed
- [ ] Any required box unticked → go back, complete the missing section, re-check
- [ ] No unresolved findings and 0 current critical gaps → verdict = **PASS**
- [ ] Any unresolved finding with confidence >= 5 or any current critical gap → verdict = **FAIL**
- [ ] Failure Modes table empty for a new codepath → verdict = **FAIL** (LLM-enforced:
    YOU must check this; no script will catch it for you.)
- [ ] Complexity-brake (⑥) FAIL → verdict = **FAIL**, narrow it directly in plan.md — NOT waivable
- [ ] Confidence < 5 findings properly suppressed to appendix

**Verdict logic:**
- **PASS**: no unresolved technical finding or current critical gap remains after fixes are applied and rechecked.
  Findings fixed during this run remain in `issues_found` as history but do not force a failed verdict.
- **FAIL**: the plan still has open technical issues or current critical gaps.
- An oversized slice (⑥ complexity brake) is a scope error; narrow it before passing.
- This is a plan-stage review. Do not run post-implementation review machinery here.

If the gate fails: go back to the unchecked dimension, evaluate it, return here.
Max 2 retries. After 2 retries with unresolved gaps → FAIL with note
"dimension(s) unevaluated".

### Mandatory outputs (regardless of findings)

- **NOT in scope**: work considered and explicitly deferred, with one-line
  rationale per item.
- **What already exists**: existing code/flows that already partially solve
  sub-problems.

---


## Step 5 — Stage findings and publish the complete Plan revision

Apply every accepted simplification through the typed base writer before emitting engineering-owned
nodes. Run `parax-plan.ts read-revision "$PLAN_TEMP"`, retain its `planBase` as
`PLAN_BASE_STATE`, and write a temporary `PLAN_BASE_INPUT` with only the accepted semantic changes to
Recommended Approach, Narrowest Wedge, Non-goals, Dependencies, or another existing base field. Then
run `replace-base "$PLAN_TEMP" "$PLAN_BASE_INPUT"` and remove the semantic input after
success. Do not edit fixed second-level headings with Edit. Make Implementation Tasks and Failure Modes
describe the same simpler design. Remove the rejected heavier mechanism from current tasks and
dependencies, but retain a short rejection reason in an applicable base body when the Plan records
alternatives. Do not add a Simplicity Ladder section or a second report.

### 5.1 Stage `## Failure Modes` from semantic records

Compose one semantic record per new codepath introduced by the reviewed Plan. The model supplies the
six values only. TypeScript owns the heading, table header, separators, row pipes, node position, and
replacement behavior. Create a transient input path:

```bash
: "${PLAN_TEMP:?set PLAN_TEMP to the complete staged Plan path}"
PLAN_TMP_DIR="${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"
mkdir -p "$PLAN_TMP_DIR"
FAILURE_MODES_INPUT=$(mktemp "$PLAN_TMP_DIR/failure-modes.XXXXXXXX.json")
printf 'FAILURE_MODES_INPUT=%s\n' "$FAILURE_MODES_INPUT"
```

Write a non-empty JSON array to `FAILURE_MODES_INPUT` with the Write tool. Do not use a heredoc,
redirection, `jq`, or hand-written Markdown for this node. Every object has exactly these string fields:

```json
[
  {
    "codePath": "create",
    "failure": "Storage write fails",
    "rescued": "yes",
    "rescueAction": "Return a clear error",
    "userSees": "The write failed and can be retried",
    "test": "failure-path test"
  }
]
```

`rescued` is only `yes | no | partial`. Every value must be one non-empty Markdown table cell: no
pipe, CR, or LF. A failure mode with no test, no error handling, and a silent user outcome is a
critical gap until the Plan records a real rescue or test and the review rechecks that current state. Then run:

```bash
bun ${PARAX_ROOT}/bin/parax-plan.ts replace-failure-modes \
  "$PLAN_TEMP" "$FAILURE_MODES_INPUT" || exit $?
rm -f -- "$FAILURE_MODES_INPUT"
```

The writer replaces every prior Failure Modes node with exactly one canonical node before
Implementation Tasks, the review report, and terminal CASE. Invalid input or an
interrupted write leaves `PLAN_TEMP` and `FAILURE_MODES_INPUT` for diagnosis and leaves
`PLAN_FILE` unchanged. An exact successful rerun produces the same canonical bytes.

### 5.2 Stage `## Implementation Tasks` and defer the phase JSONL

Prepare the typed semantic task input and run the staged Plan writer below. Determine and retain the
exact task records, but do not publish `tasks-plan-eng-review-*.jsonl` yet: the phase artifact must
not claim completion for a Plan revision that has not been published.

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

The shared Plan File Review Report step below writes `## PARAX REVIEW REPORT` from the ledger
and preserves optional terminal CASE — do not hand-write either generated section here.

### 5.3 Implementation worktree split (advisory)

Analyze the complete current Plan's implementation steps for parallel execution opportunities. This helps
the user split the build work across git worktrees (via Claude Code's Agent tool with
`isolation: "worktree"` or parallel workspaces). This is advisory only — present it in the review output;
do NOT write it into `## Implementation Tasks` or any other plan.md section (a later re-run or /parax:autoplan
aggregation rewrites that section, and /parax:ship extracts its checkboxes as deliverables).

Derive each task's **module set** by rolling its `Files` up to their directories —
e.g. `["auth/login.ts", "db/schema.ts"]` → `{auth/, db/}` (a task may touch several).
Compare at the directory level, not the file level. Two module sets overlap when they
share a directory OR when one's directory is an ancestor of the other's
(`auth/` overlaps `auth/oauth/`). A task whose `Files` is empty or unknown → treat its
module set as UNKNOWN: never call it independent, always sequence it (no parallel claim).

**Skip if:** every task's module set is essentially the same set of directories, or
there are fewer than 2 independent workstreams. In that case, write:
"Sequential implementation, no parallelization opportunity."

**Otherwise, produce:**

1. **Dependency table** — one row per task:

| Task | Modules touched | Depends on |
|------|----------------|------------|
| T1 | (directory set rolled up from its `Files`, e.g. `auth/, db/`) | (other tasks, or —) |

2. **Parallel lanes** — group tasks into lanes:
   - Tasks with no overlapping module set and no dependency go in separate lanes (parallel)
   - Tasks whose module sets overlap go in the same lane (sequential)
   - Tasks depending on other tasks go in later lanes

   Format: `Lane A: T1 → T2 (sequential, shared auth/)` / `Lane B: T3 (independent)`

3. **Execution order** — which lanes launch in parallel, which wait.
   Example: "Launch A + B in parallel worktrees. Merge both. Then C."

4. **Conflict flags** — if two parallel lanes share a directory, flag it:
   "Lanes X and Y both touch `db/` — potential merge conflict. Consider sequential
   execution or careful coordination."

### 5.4 Validate and atomically publish the complete revision

Run both commands in order:

```bash
bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP" || exit $?
bun ${PARAX_ROOT}/bin/parax-plan.ts publish-revision "$PLAN_FILE" "$PLAN_TEMP" || exit $?
```

`publish-revision` validates the complete revision and atomically replaces `PLAN_FILE`. A malformed
revision or interrupted command leaves the published Plan unchanged when publication has not begun and
preserves `PLAN_TEMP` for diagnosis. STOP on failure. Do not emit task JSONL, ledger rows, dashboard
state, or a review report after a failed publication.

### 5.5 Publish the deferred phase task artifact

Only after Step 5.4 prints `PLAN_REVISION_PUBLISHED`, run the phase publisher below. A publication failure
STOPS completion; never report the phase artifact as written when the command failed.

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

---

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
