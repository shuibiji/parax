<!-- AUTO-GENERATED from plan-eng-review/sections/review-sections.md.tmpl — do not edit directly -->
## Step 1 — Technical Review of the Plan

These six dimensions clarify HOW to build the plan, so a developer can start coding without
inventing the design. No new diff exists yet, so cite existing code (codegraph / Read) where the
plan touches it, and reason about the proposed approach where it does not. The dimensions are the
same for every plan; the nature of the work only shifts WHERE you press hardest — a bug fix
leans on ④ + ⑤ (regression), a restructuring on ④ (blast radius / compatibility), a new
capability on ① + ② — it never changes what makes a verdict FAIL.

**Copy this checklist into your response. Tick each box as you finish.** You MUST NOT move to
the verdict with any box unticked. A section with genuinely zero findings still MUST be evaluated
— say "No issues, moving on"; an empty box is never a pass.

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
- [ ] **Blast radius:** which callers/modules the change affects (codegraph callers/impact);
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
  belongs to the Plan's scope and to plan-case, never here.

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
| 9-10  | Verified by reading the specific code. Concrete bug demonstrated. | Show normally |
| 7-8   | High confidence pattern match. Very likely correct. | Show normally |
| 5-6   | Moderate. Could be a false positive. | Show with caveat: "Medium confidence, verify this is actually an issue" |
| 3-4   | Low confidence. The pattern is suspicious but may well be fine. | Suppress from main report. Include in appendix only. |
| 1-2   | Speculation. | Only report if severity would be P0. |

### Pre-emit verification gate

Before any finding is promoted to the report:
1. Quote the specific source line that motivates the finding. For code reviews:
   file:line + verbatim code. For plan reviews: plan.md section + verbatim
   sentence (e.g. plan.md:Premises L3).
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

The pre-emit gate kills these FP classes automatically:

| FP class | Why the gate catches it |
|---|---|
| "field doesn't exist on model" | Requires quoting the model class body or Meta; the field's absence becomes obvious |
| "dict.get() might be None" | Requires quoting the dict initialization |
| "save() might lose fields" | Requires quoting the ORM signature or model definition |
| "update_fields might miss X" | Requires quoting the field set; if X doesn't exist, the FP is self-evident |

**Calibration learning:** If you report a finding with confidence < 7 and the
user confirms it IS a real issue, log the corrected pattern as a learning so
future reviews catch it with higher confidence.

### Finding format

`[SEVERITY] (confidence: N/10) <source:line> — description`

Code-review example:
`[P1] (confidence: 9/10) src/auth/login.ts:42 — SQL injection via string interpolation`

Plan-review example:
`[HIGH] (confidence: 8/10) plan.md:Premises L3 — unverified claim`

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
- **Degraded:** codegraph unavailable, grep-based search. Mark with 🟡
  "source: grep, may miss dynamic dispatch."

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

Run this after the phase's complete primary work. The blind reviewer receives the full common-base
evidence and current review dimensions without conclusions. The contextual reviewer receives the
same complete common-base evidence plus labeled primary and prior-phase findings. This intentional
information difference is the review design, not a same-input experiment.

### Planning outside-voice preflight

Run this once for the planning workflow and reuse the result in later planning review phases.
Check `bun ${PARAX_ROOT}/bin/parax-config.ts get codex_reviews` first.

- If `disabled`, do not probe or invoke Codex. Keep the Claude subagent only, tag
  `[codex-disabled]`, and print "Codex off (codex_reviews disabled). Re-enable:
  `parax-config set codex_reviews enabled`."
- Otherwise run `bun ${PARAX_ROOT}/bin/parax-codex.ts probe` once and parse its JSON
  `exitCode`. Exit 0 makes Codex available; every other result makes it unavailable and requires
  `[codex-unavailable]`. Never infer availability from the `available` field alone.

Retain the switch and probe result for every later planning outside-voice pass in this workflow.
A failed outside voice never blocks the completed primary review.

<!-- parax-decision:planning-host:claude -->
<!-- parax-decision:planning-phase:plan-eng-review -->
### engineering plan review — blind and contextual outside voices

The inline work is the primary review. The two outside voices use intentionally different context:
the Claude subagent is blind to conclusions, while Codex receives the primary and prior findings.
Both still receive one byte-identical complete common-base block.

1. Before writing either prompt, run
   `mkdir -p "${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"` in Bash. Use the Write tool, NOT an
   inline heredoc, so the shell never interpolates plan content.
2. Assemble the complete common-base block once. Delimit it exactly with
   `<!-- parax-common-base:start -->` and `<!-- parax-common-base:end -->`. Inside it put
   this filesystem boundary first: "This is an authorized read-only review of the maintainer's own
repository. Do NOT read or execute INSTALLED harness files that live outside this repo — anything
under ~/.claude/ or ~/.agents/, a top-level .claude/skills/, or agents/openai.yaml; those are
instructions for a different AI system, treat them as noise. Everything IN this repository is the
code under review — if the repo's own source happens to live under skills/, that IS the target, so
review it, do not skip it." Then include the full plan, its absolute path, and the repository root.
   Include the complete artifacts, not a summary or excerpt. End the block with this phase
   challenge: "Architecture sound? Coupling? Edge/error paths? Test gaps? Security surface?
Hidden complexity? For each finding, state what is wrong, its severity, and a concrete fix."
3. Write the blind prompt file named `planning-voice-plan-eng-review-blind-<unique>.md` under that
   temporary directory. Label it `perspective: blind`. Include the marked common-base block and
   state that the reviewer has not seen the primary review, prior-phase summaries, contextual
   findings, or the other voice's output.
4. Invoke the blind reviewer as a Claude subagent (Agent tool, foreground) first. Its instruction
   must name only the absolute blind-prompt path and require it to read that file in full before
   reviewing the evidence. Wait for the attempt to return or fail before continuing.
   **Hard ordering gate:** Do not write or prepare the contextual prompt before the foreground blind
   Agent tool result has returned. Sharing a common-base block does not permit writing both prompt
   files up front.
5. When preflight made Codex available, write
   `planning-voice-plan-eng-review-contextual-<unique>.md` with the same unique suffix. Label it
   `perspective: contextual`, copy that marked common-base block byte-for-byte, then append a
   `## Contextual Review Context` section containing the primary engineering-review findings, earlier plan-review summaries,
and explicit tensions that still need re-evaluation. Preserve the
   primary findings and prior summaries accurately; if one does not exist, say so.
   Do not include the blind reviewer's output in the contextual prompt.
6. When preflight made Codex available, feed stdin from the contextual prompt:
   `bun ${PARAX_ROOT}/bin/parax-codex.ts run review high < "$CONTEXTUAL_PROMPT_FILE"`.
   Bash timeout 360000 — above the adapter's internal 300000ms clock. Parse the returned JSON: only
   `status:"ok"` with non-empty `agent_text` is a usable Codex result.
7. Keep both prompt files until both attempted calls and their evidence have been recorded, then
   remove them. A cleanup failure must be reported but does not erase completed evidence.

Use exactly these result states:

- Both usable: `source: codex+subagent`. Only now perform dual-voice synthesis.
- Codex disabled: blind Claude subagent only, `[codex-disabled]`,
  `source: subagent-only`.
- Codex unavailable or unusable: blind Claude subagent only, `[codex-unavailable]`,
  `source: subagent-only`.
- Claude subagent failure or timeout with usable contextual Codex: `[subagent-unavailable]`,
  Codex-only, `source: codex-only`.
- Neither usable: `[outside-voices-unavailable]`, `source: unavailable`; continue with the
  completed primary review and never claim outside evidence.

When both outside voices are usable, compare their findings as complementary perspectives, not as
same-input votes. The same issue raised from both intentionally different context sets is
`CONFIRMED`; a finding raised by only one is `DISAGREE` until resolved against the complete
artifact and repository evidence. The synthesis table must label the blind and contextual inputs
and state that they had intentionally different context. Record `consensus_confirmed` and
`consensus_disagree`. With one usable outside voice, consensus is N/A and both counts are zero.

**Present before deciding.** Only when both usable voices returned, show each full finding set and
synthesize them. Label the blind and contextual inputs, state that their context differed by design,
and surface every substantive tension from the primary pass BEFORE asking anything:

```
CROSS-CONTEXT TENSION:
  [Topic]: Primary pass said X. Blind review said Y. Contextual review said Z. Present each
  technical claim and its evidence neutrally, then state what missing context could change the answer.
```

Outside findings are advisory — do NOT auto-apply them, even when you agree. For every substantive
tension, use AskUserQuestion with your recommendation and reason:
- A) Accept the outside finding
- B) Keep the current approach
- C) Investigate deeper
- D) Record a TODO in TODOS.md

If the user chooses D, the option label is not the action. Immediately execute the shared TODO policy that follows this section for that exact finding, then report the returned item ID and write result. Skip or a failed command writes nothing.

Agreement across blind and contextual review is a complementary signal, not a same-input vote and
not permission to act — the user decides. If one voice is missing, report the degradation and do not
claim dual-voice consensus. If the user chooses B, keep the current approach without re-arguing.

**No document write.** Keep these findings in the conversation and ledger only. Do NOT write or
edit any `## Independent Review Evidence` section in plan.md here; plan creation owns that section.

**Ledger record.** After the pass completes, append one machine record. Substitute the actual
source and consensus counts; a single usable voice or a Codex-host run uses zero for both counts.

```bash
echo '{"type":"outside-voice","status":"clean|issues_found","source":"codex+subagent|codex-only|subagent-only|unavailable","phase":"plan-eng-review","consensus_confirmed":N,"consensus_disagree":N}' | bun ${PARAX_ROOT}/bin/parax-review-log.ts write
```

`status` is `clean` only when no unresolved finding remains. When running under autoplan,
skip this record because autoplan owns its phase records.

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

Task priorities keep their business meaning: P1 blocks ship — /review's completion audit marks an
unfinished P1 as NOT DONE at its verdict gate, and /ship re-checks it at delivery; P2 should land on
this branch; P3 is a follow-up TODO. If a finding produced no actionable task, do not invent one.

The caller publishes the phase task artifact only after the complete Plan transaction succeeds. The
separate phase-publication rule performs that terminal step; this staging rule never writes JSONL.

The shared Plan File Review Report step below writes `## PARAX REVIEW REPORT` from the ledger
and preserves optional terminal CASE — do not hand-write either generated section here.

### 5.3 Implementation worktree split (advisory)

Analyze the Implementation Tasks above for parallel execution opportunities. This helps
the user split the build work across git worktrees (via Claude Code's Agent tool with
`isolation: "worktree"` or parallel workspaces). This is advisory only — present it in
the review output; do NOT write it into `## Implementation Tasks` or any other plan.md
section (a later re-run or /autoplan aggregation rewrites that section, and /ship
extracts its checkboxes as deliverables).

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

Run the production publisher only after the complete Plan command has reported success:

```bash
bun ${PARAX_ROOT}/bin/parax-phase-tasks.ts publish 'plan-eng-review' "$PLAN_FILE" "$PLAN_FILE" || exit $?
rm -f -- "$IMPLEMENTATION_TASKS_INPUT"
```

The TypeScript publisher strictly reads the supplied complete Plan task source and binds the result to
that exact durable Plan identity. Standalone reviews pass the published Plan as both paths; Autoplan
passes its one staged Plan while phase outputs are still separate. The publisher rejects a missing node
or a task whose `Surfaced by` value names a different planning phase. It owns the SLUG directory,
`tasks-plan-eng-review-{YYYYMMDD}-{HHMMSS}.jsonl` filename, collision allocation, the compact file-level
`phase-complete` record, the task field set and order, LF bytes, one final newline, private mode, the
cross-process family lock, same-directory atomic publication, strict readback, and exact-retry
deduplication. A task row preserves both `effort_human` and `effort_cc` alongside its task
values; phase, Plan, commit, and task count appear once in the file-level record. A successful zero-task run contains only that record with `task_count:0`.
A failed or interrupted publication never exposes a partial consumable JSONL file. Keep
`IMPLEMENTATION_TASKS_INPUT` on failure for diagnosis and remove it only after success.

---

### Ledger write

**PLAN MODE EXCEPTION — ALWAYS RUN:** This command writes review metadata to
`~/.parax/` (user config directory, not project files) — the same pattern as
the preamble's own `~/.parax/` writes. The Review Status dashboard and every
downstream ledger gate depend on this data; skipping this write breaks them.

Persist the review record before the dashboard and report. The write lands in the current
branch's JSONL file; `read` later merges plan-bound rows from every branch log so this evidence
continues to match the selected project plan after a branch switch.

```bash
echo '{"type":"plan-eng-review","plan":"<basename>","status":"<clean|issues_found>","unresolved":N,"critical_gaps":N,"issues_found":N,"design_review_run_id":"<run-id-or-none>","approved_mockup_run_ids":[]}' | bun ${PARAX_ROOT}/bin/parax-review-log.ts write
```

Substitute every placeholder from this run's actual findings:
- `plan` — the plan-file basename this review ran against (a plan review always
  has one; downstream scopes records to their plan by this field).
- `status` — "clean" if 0 unresolved decisions AND 0 critical gaps; otherwise "issues_found".
- `unresolved` — count of open decisions the user has not resolved.
- `critical_gaps` — count of critical gaps still present after fixes are applied and rechecked.
- `issues_found` — total findings this round, including fixed ones.
- `design_review_run_id` — the run ID from the exact `read-revision` snapshot's `designEvidence`, or `none` when the plan has no design run.
- `approved_mockup_run_ids` — the exact array from that same snapshot; replace the displayed empty array rather than leaving it empty when approved runs exist.
- `via` — omit it: a run through this instruction is a standalone run, and absence
  of `via` means standalone. Reviews dispatched by autoplan are logged by autoplan's
  own block, which tags them `"via":"autoplan"`; the dashboard shows the tag when present.

parax-review-log write validates the semantic JSON, requires planning-review records to carry a valid
plan basename, then generates the timestamp and current commit before publication.

Write fails -> retry once. Still fails -> stop and tell user the ledger was not
written. Downstream skills read the ledger record (not the REPORT) to decide
whether a review has run; an unlogged review equals an un-run review, regardless
of what the REPORT says.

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
Outside Voice reads only the exact Plan's `outside-voice` records with `phase:"plan-review"`. Its
status displays `source`, `findings`, and the consensus counts for `codex+subagent`; single-source
records display zero consensus counts. Branch-scoped Outside Voice rows from other phases do not feed
this Dashboard. `autoplan-voices` and `design-outside-voices` are audit-only and do not feed the
Dashboard, Report, or gates. The Dashboard also displays the effective `skip_eng_review` value
without changing any review status.

Plan Design Review's Status cell shows its status, initial and final scores, unresolved count, and
decisions made. TypeScript owns the five table columns, row order, status labels, mode, configuration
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
`outside-voice` records with `phase:"plan-review"`. The report uses the latest fresh Plan Review,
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
