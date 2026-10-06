<!-- AUTO-GENERATED from plan-review/sections/review-sections.md.tmpl — do not edit directly -->
## Phase 2: Foundation Analysis

Use the latest strict `PLAN_SNAPSHOT`, repository evidence, and relevant prior Plan Direction. The fixed
Plan base fields are `problemStatement`, `motivation`, `constraints`, `narrowestWedge`, `nonGoals`,
`premises`, `approachesConsidered`, `recommendedApproach`, `risksAndDrawbacks`, `dependencies`,
`openQuestions`, `successCriteria`, `distributionPlan`, `nextSteps`, and
`independentReviewEvidence`.

For every finding, name the exact field and quote its current text when present. If content is absent,
name the missing field. When code contradicts the Plan, cite both the field and `file:line` evidence.

### Premise Challenge

Confirm that the Plan addresses the real problem and user outcome, what happens if nothing changes,
and which existing behaviors, interfaces, compatibility guarantees, and persisted data must remain
unchanged. Classify every material premise as confirmed, revised, or rejected from evidence. Agreement
alone does not confirm it and suspicion alone does not reject it.

### Re-run Plan clarification when the requirement itself is wrong

If the Premise Challenge shows that the problem definition or requested outcome must be worked out
again, ask the user once whether to run the requirement-shaping part of `/plan`. If the user declines,
continue this Plan Review from the current evidence and do not ask again during this run.

If the user accepts, use the Read tool to load the complete
`${PARAX_ROOT}/skills/plan/SKILL.md`. If that file cannot be loaded, state that Plan clarification is
unavailable and continue this review from the current `PLAN_TEMP`; never invent the missing Plan rules.
The parent `/plan-review` controls this nested execution. Follow only these named sections from the
loaded Plan Skill, in their original order:

1. `Phase 1: Context Gathering`
2. `Phase 2: Requirement Clarification`
3. `Phase 2.5: Related Plan Discovery`
4. `Phase 2.75: External Practices`
5. `Phase 3: Premise Challenge`
6. `Phase 4: Alternatives Generation`
7. `Phase 4.5: Plan Synthesis`

Skip the Plan Skill's Preamble, Prior Decisions, Prior Learnings, independent review, formal Plan write,
publication, Decision Log, Learning, Exit, Handoff, and next-step recommendation. A related Plan found by
Phase 2.5 is evidence only: this nested run cannot replace `PLAN_FILE`, create a successor Plan, or change
the current Plan's identity. If a loaded section would leave the allowed list, return control to the parent
instead. If the nested work fails before producing confirmed revised semantics, explain what was unavailable
and continue the current review without fabricating changes.

After the nested sections return confirmed semantics, compare every Plan base field with
`PLAN_SNAPSHOT.planBase` and the latest strict `PLAN_TEMP` readback. Build one flat
`PlanBaseUpdate` JSON object containing only fields whose confirmed non-empty string value actually
changed. Allowed keys are the existing Plan base section fields plus `independentReviewEvidence`.
Do not include `null`, unchanged fields, `supersedes`, `restorePoint`, Failure Modes, Implementation
Tasks, Review Report, or CASE. An empty difference means no update command is needed.

For a non-empty difference, use the Write tool to stage that JSON in one unique file under
`${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/`, read it back, and then update only the current revision:

```bash
: "${PLAN_TEMP:?set PLAN_TEMP from prepare-revision}"
: "${PLAN_BASE_UPDATE_INPUT:?set PLAN_BASE_UPDATE_INPUT to the staged JSON path}"
bun ${PARAX_ROOT}/bin/parax-plan.ts update-base "$PLAN_TEMP" < "$PLAN_BASE_UPDATE_INPUT" || exit $?
bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP" || exit $?
rm -f -- "$PLAN_BASE_UPDATE_INPUT"
```

Retain the successful `read-revision` object as the new `PLAN_SNAPSHOT`. Confirm that every supplied
field changed, every omitted field stayed byte-equivalent in semantic value, and the same `PLAN_TEMP`
path remains active. A failed update or strict readback stops the workflow and preserves `PLAN_TEMP` plus
the staged JSON for diagnosis. The model never edits `PLAN_FILE` directly.

### Existing Code Leverage

Map every sub-problem to existing production code, types, scripts, configuration, documents, tests, and
prior artifacts. State what can be reused, what would be duplicated, and why replacement is justified.
Do not propose a parallel mechanism when the current production path can be extended safely.

### Dream State Mapping

Describe the technically ideal state twelve months from now and the exact delta delivered by this Plan:

```text
CURRENT STATE -> THIS PLAN -> 12-MONTH IDEAL
```

Keep the ideal tied to the requirement. It is evidence for the later scope decision, not permission to
expand the Plan silently.

### Implementation Alternatives

Compare at least two genuinely different, implementable approaches when two exist. Include the narrowest
complete approach and the best long-term structure, with equal consideration. For each approach state the
change boundary, existing code reused, overall effort as `S | M | L | XL`, benefits, drawbacks, main risk,
dependency order, and verification. This effort describes the whole approach, not individual tasks.

When only one approach survives, name the rejected alternatives and the concrete reason each is not
viable; do not manufacture a fake option. Recommend the approach that best serves the requirement, not
automatically the smallest. Any change to the accepted Plan direction is a substantive finding and needs
its own AskUserQuestion.

### Counter-evidence and Confidence

**Counter-evidence — try to falsify the approach's maturity and precedent**

This is the falsification half of the pair: the preamble's Search Before Building governs
your EVIDENCE (what is the source, how sure are you); this step hunts for COUNTER-evidence
(has anyone actually done this, is it dead, is there a documented reason not to).

Run BEFORE the second-opinion step (Outside Voice / Adversarial Review) so its
findings become ammunition for the challenge. Every path below ends in either a finding or
a 🟡 mark — this step never exits silently, so a skip is always auditable:
0. Applicability: software / mixed project → run. Pure document project (no code, nothing
   to be dated or deprecated) → skip, mark 🟡 "counter-evidence skipped — document project".
1. Privacy gate (ask first): "Search with generalized terms only — no project name, no
   internal identifiers?" Decline → skip, mark 🟡 "counter-evidence skipped — privacy".
2. One targeted search (native WebSearch), at most one:
   The question to answer: Is this a mature, current way to do it, or a dated / fringe / made-up one? Does anyone do it this way? Is there a now-standard alternative the plan ignored?
3. Found precedent / counter-evidence → record it as a finding WITH its source URL, and
   grade what you found with the preamble's three layers: **[Layer 1]** the official docs
   settle it · **[Layer 2]** current practice leans this way, no hard consensus ·
   **[Layer 3]** nothing authoritative — you are reasoning from first principles.
   Falsification does not replace the evidence grading; it FEEDS it.
4. Found NOTHING → absence is a signal, not a proof. A search budget this small failing to
   surface prior art does not establish that none exists — the approach may be novel, niche,
   or differently named, and it may equally be fabricated. Report it at that strength:
   mark 🟡 "no precedent found in this search — confirm this is intended, not invented",
   and let the user settle it. Never state that no precedent EXISTS.
5. Search fails / WebSearch unavailable / internal-only system with no public prior art →
   degrade, mark 🟡 "counter-evidence unavailable", do NOT block.
6. Record support and counter-evidence separately, including the conditions under which each
   applies. If they point to the same outcome, resolve it without asking. A material unresolved
   conflict is one issue: ask one AskUserQuestion that presents both sides, the deciding condition,
   and a recommendation. Do not ask one question for support and another for counter-evidence.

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

Apply counter-evidence and confidence to the premise, reuse, ideal-state, and alternative conclusions.
For every substantive foundation finding, show `CRITICAL GAP`, `WARNING`, or `OK`, call AskUserQuestion
once, and wait. Accepted changes join the staged Plan update; deferred work joins the later TODO proposals;
rejected findings do not change formal state. Finish every question before entering Phase 3.

---

## Phase 3: Scope Review and Plan Direction

### Select one scope mode

Use exactly one mode:

- `SCOPE_EXPANSION`: propose a more valuable complete version and decide every addition separately
- `SELECTIVE_EXPANSION`: keep the current Plan as the baseline and offer optional additions separately
- `HOLD_SCOPE`: add no functionality and make the accepted scope technically complete
- `SCOPE_REDUCTION`: find the smallest scope that still delivers the core user value

Recommend `SCOPE_EXPANSION` for a new feature, `SELECTIVE_EXPANSION` for an iteration on an existing
system, and `HOLD_SCOPE` for a bug fix or refactor. When the Plan touches more than 15 files, recommend
`SCOPE_REDUCTION`. If the user already explicitly asked to expand, selectively expand, hold, or reduce
scope, adopt that mode without asking again. Otherwise present the four modes through one
AskUserQuestion. These choices differ in kind, not completeness; do not score them as shortcuts.

Once selected, do not drift to another mode silently.

### Run the selected scope review

For `SCOPE_EXPANSION`, describe the 10x version, the Platonic Ideal, and at least five concrete value
opportunities. For `SELECTIVE_EXPANSION`, first run the Hold Scope complexity check, then surface optional
expansions; when more than eight exist, show the most important five or six first and state that the rest
are available on request. For `HOLD_SCOPE`, test whether the same result needs fewer files or components;
when it touches more than eight files or adds more than two classes or services, raise a complexity
challenge. For `SCOPE_REDUCTION`, identify the minimum that ships user value and distinguish work that
must land together from work that can follow.

For each concrete addition or removal proposal, use one AskUserQuestion and record exactly one result:
`ACCEPTED`, `DEFERRED`, or `SKIPPED`. Accepted proposals enter the current Plan. Deferred proposals enter
the Phase 6 TODO write without being asked again. In expansion modes, skipped proposals remain only in
Plan Direction. Hold and Reduction create no Plan Direction and do not persist skipped proposals
elsewhere. A skipped Reduction removal stays in the original formal Plan scope.

Track `scope_proposed`, `scope_accepted`, and `scope_deferred` from explicit expansion-mode decisions.
All three values are zero for Hold and Reduction. Before proceeding, walk foundations, core logic,
integration, and tests or rollout for Expansion, Selective Expansion, and Hold, then ask each unresolved
implementation decision now. Reduction already defines its minimum boundary and skips this extra walk.

### Plan Direction artifact

Run this section only for `SCOPE_EXPANSION` and `SELECTIVE_EXPANSION`. `HOLD_SCOPE` and
`SCOPE_REDUCTION` never create, update, read, or archive a Plan Direction during this phase.

First ask TypeScript for archive candidates:

```bash
bun ${PARAX_ROOT}/bin/parax-plan-direction.ts archive-candidates || exit $?
```

A candidate is eligible only when it is older than 30 days or its recorded branch is merged or deleted.
The command only lists candidates. Present each candidate and its reasons through a separate
AskUserQuestion. Run `parax-plan-direction.ts archive "<exact-path>"` only after the user explicitly
approves that exact move. Never archive automatically, delete an artifact, or overwrite an existing
same-name file in `archive/`.

Create one complete semantic JSON object with the Write tool in a unique file under
`${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/`. Use this exact closed field order:

```json
{
  "featureName": "...",
  "featureSlug": "lowercase-kebab-case",
  "mode": "SCOPE_EXPANSION",
  "vision": {
    "tenXCheck": "...",
    "platonicIdeal": "..."
  },
  "scopeDecisions": [
    {
      "proposal": "...",
      "effort": "M",
      "decision": "ACCEPTED",
      "reasoning": "..."
    }
  ],
  "reviewerConcerns": []
}
```

Use `SCOPE_EXPANSION | SELECTIVE_EXPANSION` for `mode`; Proposal effort is only `S | M | L`;
and Decision is only `ACCEPTED | DEFERRED | SKIPPED`. `platonicIdeal` is a non-empty string only
for `SCOPE_EXPANSION` and must be `null` for `SELECTIVE_EXPANSION`. Initially use an empty
`reviewerConcerns` array. Accepted and Deferred lists are derived from `scopeDecisions`; do not
supply duplicate lists or fixed Markdown.

Write and strictly read the artifact:

```bash
: "${PLAN_DIRECTION_INPUT:?set PLAN_DIRECTION_INPUT to the staged JSON path}"
bun ${PARAX_ROOT}/bin/parax-plan-direction.ts write "$PLAN_DIRECTION_INPUT" || exit $?
: "${PLAN_DIRECTION:?set PLAN_DIRECTION to the exact returned path}"
bun ${PARAX_ROOT}/bin/parax-plan-direction.ts read "$PLAN_DIRECTION" || exit $?
```

TypeScript generates the date, current Branch, Repo, Mode display, fixed Markdown, and exact path under
`${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/plan-directions/`. Rewriting the same feature slug
on the same day atomically replaces that active file; a later date creates a new file and preserves
history. Retain the writer's exact `PLAN_DIRECTION` path for this run. On a later invocation,
`parax-plan-direction.ts latest` finds the newest strict artifact matching the current Repo and Branch.
Do not reconstruct the path, add a Plan field, bind the artifact one-to-one to `PLAN_FILE`, or copy it
to the repository. Remove `PLAN_DIRECTION_INPUT` only after the final write and strict read succeed.

### Spec Review

After the first strict readback, dispatch one fresh Claude with the Agent tool. Give that reviewer only
the exact `PLAN_DIRECTION` content and ask it to check completeness, consistency, clarity, scope,
and implementability. Require numbered issues, a specific correction for each issue, and a final
`Quality score: N/10`. The reviewer is read-only and cannot call a writer or edit the artifact.

Run at most three review rounds. After each usable response:

1. Show every issue in full.
2. Fix wording, missing detail, or internal contradiction only when doing so preserves every Proposal,
   Effort, Decision, Accepted, Deferred, Skipped, and Vision decision already made by the user.
3. Return any scope or direction change to this session and ask the user through one AskUserQuestion per
   issue. Never let the reviewer silently change the meaning.
4. When an accepted correction changes the artifact, update the complete semantic JSON with the Write
   tool, run the same `parax-plan-direction.ts write` command, and strictly read the returned path again.

Stop early when no issue remains. If two consecutive rounds report the same unresolved issue, stop the
loop and write those remaining issues into `reviewerConcerns`; do not run a third copy of the same
argument. `## Reviewer Concerns` appears only when the final issue list is non-empty. A failed,
unavailable, or empty Claude response does not block Plan Review: show `Spec Review unavailable`, keep
the last strictly read Plan Direction, and continue without inventing a review result.

After one or more usable rounds, stage one closed metrics object with the Write tool in the ParaX
temporary directory. Supply only these fields in this order:

```json
{"iterations":2,"issues_found":4,"issues_fixed":3,"remaining":1,"quality_score":8}
```

`iterations` is 1-3; `issues_found`, `issues_fixed`, and `remaining` are non-negative integers;
`quality_score` is 1-10. Count distinct issues across the usable rounds and use the final usable quality
score. Then write the statistic:

```bash
: "${SPEC_REVIEW_INPUT:?set SPEC_REVIEW_INPUT to the staged JSON path}"
if SPEC_REVIEW_RESULT=$(bun ${PARAX_ROOT}/bin/parax-spec-review.ts write plan-review   "$PLAN_FILE" "$SPEC_REVIEW_INPUT" 2>&1); then
  printf '%s
' "$SPEC_REVIEW_RESULT"
  rm -f -- "$SPEC_REVIEW_INPUT"
else
  SPEC_REVIEW_STATUS=$?
  printf 'Spec Review metrics unavailable: %s
' "$SPEC_REVIEW_RESULT" >&2
  printf 'Spec Review metrics exit: %s
' "$SPEC_REVIEW_STATUS" >&2
fi
```

TypeScript generates `skill`, `ts`, and the Plan basename, writes
`${PARAX_STATE_ROOT:-$HOME/.parax}/analytics/spec-review.jsonl` with private canonical JSONL, and
strictly reads it back. Standalone Plan Review never writes `via`. This write is best-effort: invalid
input or a write failure produces no new record, reports the actual error, preserves the staged input for
diagnosis, and does not affect Plan Direction, the formal Plan, Outside Voice, Ledger, Dashboard, or
Review Report.

The exact Plan Direction from this run is input to every later Phase 4 scope check. If a Phase 4 or Phase 5
user decision changes Vision, Proposal, Effort, Decision, Accepted, Deferred, Skipped, or Reviewer Concerns,
rewrite the full semantic input through `parax-plan-direction.ts write` and strictly read the returned exact
path before continuing.

---

## Phase 4: Review Sections

Use the latest strict `PLAN_SNAPSHOT`, all accepted scope decisions, and the exact current Plan Direction
when one exists. Sections 1-10 always run. Run Section 11 only when `UI_SCOPE=yes`; otherwise state
`OK: skipped because the Plan has no UI scope`. Never combine sections or save all questions for the end.

Use this finding shape:

```text
[CRITICAL GAP | WARNING | OK] (confidence: N/10) <section> — <problem and impact>
Plan field: <field name>
Plan evidence: "<exact text>" | MISSING
Code evidence: <file:line> | N/A
Recommendation: <specific correction and reason>
```

Every substantive finding receives its own AskUserQuestion. After each Section, finish all its questions,
state the result, and pause before moving to the next Section. Count every substantive primary-review
finding in `issues_found`, including findings fixed later. Outside Voice findings never enter this count.

### 1. Architecture

Evaluate and diagram component boundaries, dependencies, the happy, missing, empty, and upstream-error
paths of each new flow, state transitions including invalid transitions, coupling, 10x and 100x pressure,
single points of failure, security boundaries, integration failures, and rollback posture. Check every
accepted scope change for architectural fit. Produce the full system architecture diagram. Resolve each
finding, state the Section result, and pause.

### 2. Error & Rescue

Map every fallible method, service, command, and code path to the exact failure or error type, whether it
is rescued, the rescue action, what the user sees, the proving test, and whether diagnostic evidence is
logged. Flag catch-all handling, swallowed errors, unsafe retries, malformed or empty external responses,
partial writes, and failure reported as success. For model calls, treat malformed output, empty output,
invalid JSON, refusal, and timeout as distinct paths. Resolve each finding, state the Section result, and
pause.

### 3. Security

Evaluate attack surfaces, input validation, authorization and object ownership, IDOR, secrets,
dependencies, data classification, command, SQL, template and prompt injection, and audit logging. For each
finding state threat, likelihood, impact, and mitigation status. Use concrete inputs and paths. Resolve each
finding, state the Section result, and pause.

### 4. Data Flow & Interaction

Trace every flow as `input -> validate -> transform -> persist -> output`, including nil, empty, wrong type,
oversized input, stale data, duplicate work, timeout, OOM, conflict, lock, encoding, and partial success.
For visible interactions, check repeated actions, navigation during work, slow connections, retries while
in flight, back navigation, zero or huge results, stale state, and partial background completion. Produce
the Data Flow and applicable State Machine diagrams. Resolve each finding, state the Section result, and
pause.

### 5. Code Quality

Check organization, current module conventions, reuse, duplication, naming, error placement, branch
complexity, over-design, and under-design. Cite the current production pattern whenever the Plan conflicts
with it. Resolve each finding, state the Section result, and pause.

### 6. Tests

Inventory every new UX flow, data flow, code branch, asynchronous operation, integration, recovery path,
and failure mode. Map each to unit, integration, system, E2E, malicious-input, chaos, or load coverage as
applicable. Require the happy path, specific failure, boundary values, and concurrency where the behavior
allows it. Identify time, randomness, ordering, network, and external-service flakiness. For prompt or
model work, name the repository's actual eval suite and baseline. Resolve each finding, state the Section
result, and pause.

### 7. Performance

Check query multiplication, maximum memory, indexes, cache validity, expensive recomputation, background
work size and retries, slow paths, p99 behavior, and connection-pool pressure. State what breaks first at
10x and 100x. Do not invent numeric targets without evidence. Resolve each finding, state the Section
result, and pause.

### 8. Observability

For every production path, identify structured logs, metrics, traces, alerts, Dashboard panels, debugging
evidence, administrative tools, and Runbook response. Check that sensitive values are not logged and that
partial success differs from full success. `logged:no` or `logged:partial` in a Failure Mode creates an
Observability finding even when it does not independently create a Critical Gap. Resolve each finding,
state the Section result, and pause.

### 9. Deployment

Check migration safety, compatibility, feature controls, rollout order, mixed-version behavior, rollback,
environment parity, pre-release verification, smoke tests, and the first post-deploy checks. Map failed
migration, partial rollout, and rollback data compatibility. Produce Deployment and Rollback diagrams.
Resolve each finding, state the Section result, and pause.

### 10. Long-Term Trajectory

Identify technical, operational, test, and documentation debt, path dependence, knowledge concentration,
ecosystem fit, and one-year readability. Rate reversibility from 1 to 5. For expansion modes, verify that
accepted additions form one coherent direction and that the architecture supports likely follow-up work.
Resolve each finding, state the Section result, and pause.

### 11. Design & UX

When `UI_SCOPE=yes`, check information order, loading, empty, error, success, and partial states; the user
journey; design-system fit; responsive behavior; keyboard and screen-reader behavior; contrast; touch
targets; and trust-sensitive actions. Produce the applicable user-flow or state-transition diagram. This
is Plan-level intent, not a rendered-pixel audit. Resolve each finding, state the Section result, and pause.

### Anti-shortcut clause

**The `## PARAX REVIEW REPORT` is the OUTPUT of the interactive review, not a substitute
for it.** Writing every finding into one plan write without firing AskUserQuestion
is the precise failure mode this gate prevents — the model explored, found issues,
and dumped them into a deliverable rather than walking the user through them.
If you have ANY non-trivial finding in any dimension, the path from finding to
verdict goes THROUGH AskUserQuestion. Zero findings in every dimension is the
only path to verdict that bypasses AskUserQuestion. If you find yourself wanting
to write the `## PARAX REVIEW REPORT` with findings before asking, stop and call
AskUserQuestion now — recognize the pattern.

### Stage every accepted primary change

Before Outside Voice, apply all user-accepted Phase 2-4 changes to the same `PLAN_TEMP`.

1. Strictly read the latest complete revision. Build one flat `PlanBaseUpdate` containing only changed,
   non-empty base-field strings. Each value is the complete new field body. Omit unchanged fields; never
   provide `null`, an empty object, headings, unknown fields, or tail-node content. Stage the JSON with the
   Write tool, then pass it to `parax-plan.ts update-base "$PLAN_TEMP"` through stdin. Skip only this command
   when no base field changed. Strictly read `PLAN_TEMP` immediately after a successful update.
2. Stage the complete accepted Failure Modes array with objects containing exactly `codePath`, `failure`,
   `rescued`, `rescueAction`, `userSees`, `test`, and `logged`. Both `rescued` and `logged` allow only
   `yes | no | partial`. Use `parax-plan.ts replace-failure-modes "$PLAN_TEMP" "$FAILURE_MODES_INPUT"`,
   then strictly read `PLAN_TEMP`. A row with `rescued:no`, no test, and a silent user result is a
   `CRITICAL GAP`; logging status contributes to Observability rather than deciding that gap alone.
3. Create the complete accepted Implementation Tasks through the typed rule below. Task-level human and
   Claude Code effort use only `~<positive integer><min|h|d|w>` such as `~15min`, `~2h`, `~3d`, or `~1w`.
   Scheme-level `S/M/L/XL` and proposal-level `S/M/L` never enter a task.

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

After the task writer succeeds, run `parax-plan.ts read-revision "$PLAN_TEMP"` and retain the result as the
latest `PLAN_SNAPSHOT`. Preserve all semantic input files until the durable Plan publishes. Any writer or
strict-read failure stops here, leaves `PLAN_FILE` unchanged, and preserves the staged inputs for diagnosis.

---

## Phase 5: Outside Voice

Run this phase only after all accepted Phase 2-4 changes reached the same `PLAN_TEMP` and its
latest strict readback is retained as `PLAN_SNAPSHOT`. Outside Voice is advisory and an unavailable
output does not block Phase 6.

### Planning outside-voice availability

The standalone Plan Review runner owns the current-host boundary, Codex enablement, and reviewer
availability. Do not run a separate probe. The runner always attempts fresh Claude first, never starts
Codex as its own Outside Voice when the current host is Codex, reports both concrete result states,
and continues after either permitted reviewer fails.

<!-- parax-decision:planning-host:claude -->
<!-- parax-decision:planning-phase:plan-review -->
### plan review — outside voices

The current session performs the primary review and is not an Outside Voice. Run fresh Claude first in the foreground.
After Claude returns, fails, or reaches its real inactivity timeout, run Codex second when enabled and available unless the current host is Codex.
When the current host is Codex, the runner still attempts fresh Claude first and never starts Codex as its own Outside Voice.
Finish both attempted calls before synthesis when both reviewers are permitted; otherwise finish every permitted call before synthesis.

1. Run `mkdir -p "${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"` in Bash. Use the Write tool, NOT an
   inline heredoc, so the shell never interpolates Plan content.
2. Assemble one closed-evidence prompt. Delimit its evidence exactly with
   `<!-- parax-common-base:start -->` and `<!-- parax-common-base:end -->`. Include
   the repository root; the latest strict PLAN_TEMP body, complete when its UTF-8 length
is at most 30KB or the same first 30KB at a valid UTF-8 boundary followed by
[PLAN TRUNCATED TO FIRST 30KB] when larger; and the complete current Plan Direction when one exists. The repository root is identification and filesystem-boundary metadata only;
   it is not permission to inspect repository files. Include this challenge: "Premises stated or assumed? Right problem? Alternatives dismissed too fast?
6-month regret? For each finding, state what is wrong, its severity, and a concrete fix."
3. The prompt must require one direct review answer and state that the reviewer may use only the
   supplied evidence. It must prohibit repository files, Git history, tests, external sources,
   web access, tools, skills, agents, and additional review dispatch. It must not contain
   primary-review conclusions or either Outside Voice output.
4. Write the complete prompt once to
   `planning-voice-plan-review-closed-<unique>.md`. Start
   `bun ${PARAX_ROOT}/bin/parax-plan-review-voices.ts high claude < "$OUTSIDE_VOICE_PROMPT_FILE"` as
   one background Bash task so the host adds no fixed total generation timeout. After Bash returns
   the background task ID, use `TaskOutput` with `block:true` as the only wait path. If it reports
   that the task is still running, call `TaskOutput` again with the same task ID. Starting the runner
   is dispatch, not completion. Treat the task as a foreground workflow gate: do not synthesize or
   enter Phase 6 until TaskOutput returns one terminal JSON result. The runner preserves the prompt
   bytes and gives every attempted reviewer byte-for-byte identical input.
5. The runner disables every reviewer tool at runtime. It terminates a reviewer and all descendants
   after 300000ms without model progress, resets that reviewer's timer only for attributable model
   stream events, and does not impose a fixed total timeout while valid progress continues. Logs,
   process liveness, keepalives, and system events do not reset the timer. Partial, failed,
   tool-using, incomplete, and multi-answer output is unusable.
6. Parse the returned JSON. Only reviewer `status:"ok"` with non-empty `agent_text` is usable.
   Record both concrete result states and the runner's `source`. Remove the prompt file only after
   the runner finishes and its evidence is recorded. Report cleanup failure without erasing
   completed evidence.

Use exactly these result states:

- Both usable: `source: codex+subagent`. Synthesis may calculate consensus.
- Codex disabled: `[codex-disabled]` and `source: subagent-only` when Claude
  is usable.
- Codex unavailable or unusable: `[codex-unavailable]` and
  `source: subagent-only` when Claude is usable.
- Claude failure or timeout with usable Codex: `[subagent-unavailable]` and
  `source: codex-only`.
- Neither usable: `[outside-voices-unavailable]` and
  `source: unavailable`. Display the concrete failures, continue with
  the primary review, persist no Outside Voice record, and fabricate no outside evidence.

When both outputs are usable, compare them against the identical Plan evidence and Plan Direction.
The same issue in both is `CONFIRMED`. A substantive difference is `DISAGREE`. A missing output
can never confirm an issue. A critical issue from only one output remains visible. Present every
substantive outside finding and cross-model tension for a user decision. Agreement is evidence, not
permission to modify the Plan. With one usable output, both consensus counts are zero.

Display every usable output without dropping substantive findings. Deduplicate the findings shown to
the user, but keep every critical issue raised by only one output visible. Present every substantive
outside finding and cross-model tension through its own AskUserQuestion. The user decides whether to
accept it, keep the current Plan, investigate further, or defer it. Agreement never authorizes a Plan
change.

Apply only accepted changes through the same typed base, Failure Modes, Implementation Tasks, and Plan
Direction writers used earlier. Re-run every completed section affected by new content. Run
`parax-plan.ts read-revision "$PLAN_TEMP"` after every Plan writer and again before Phase 6, retaining
the latest result as `PLAN_SNAPSHOT`. Deferred findings join the Phase 6 TODO proposals; rejected
findings do not change formal state.

For an interrupted Phase 5, do not reuse an incomplete result or present an old output as current
evidence. A rerun executes Claude first and Codex second again. Do not add a checkpoint, recovery queue,
or persisted retry state. Remove prompt files only after the attempted calls and accepted changes have
been handled.

Set `outsideVoice` to `null` when neither output is usable. Otherwise retain exactly the actual
`source`, deduplicated `findings` count, `consensus_confirmed`, and
`consensus_disagree` for the Phase 6 strict transaction. `unavailable` is display-only and must
not be persisted as an Outside Voice record.

---

## Phase 6: Finalize and Publish

### Required Outputs

Before formal publication, display all of the following in the session using the user's language for
semantic content and the fixed English labels shown here:

- `NOT in scope`
- `What already exists`
- `Dream state delta`
- `Error & Rescue Registry`
- `Failure Modes Registry`
- `TODO proposals`
- `Scope Expansion Decisions`
- `Architecture`, `Data Flow`, `State Machine`, `Error Flow`, `Deployment`, and `Rollback` diagrams
- `Stale Diagram Audit`
- `Implementation Tasks`
- `Completion Summary`
- `Unresolved Decisions`

Audit every existing diagram in files the Plan touches and state whether it remains accurate. Mark a
required diagram `N/A` only when that flow truly does not exist and give the reason.

Persist accepted semantic content only in existing owned locations. `NOT in scope` goes to `nonGoals`.
Existing code that changed the choice goes to `approachesConsidered`; implementation that must be reused
goes to `recommendedApproach`. Dream-state delta goes to `recommendedApproach`, `successCriteria`, or
`nextSteps`. Architecture, Data Flow, and State Machine go to `recommendedApproach`. Error Flow and Error
& Rescue go to typed Failure Modes and `risksAndDrawbacks`. Deployment and Rollback go to
`distributionPlan`. Unresolved decisions go to `openQuestions` and the Ledger count. Scope proposals and
their reasons stay in Plan Direction. Accepted scope enters the relevant base fields and Implementation
Tasks. Deferred work goes to `TODOS.md`. Do not add a new second-level Plan heading.

### TODO proposals

Do not ask again about an item already marked `DEFERRED` in Phase 3; it is already approved for the TODO
write. For every other candidate, show What, Why, Pros, Cons, Context, `S | M | L | XL` effort, priority,
and dependencies, then ask separately:

- A. Add to TODOS.md
- B. Skip
- C. Build it in the current Plan

Choice C adds the work to the current Plan and Implementation Tasks; it never writes implementation code
inside this review. If any choice changes a completed Section, re-run that Section. Update the Plan
Direction through its TypeScript writer when Vision or scope changed. Then rebuild the affected base field,
Failure Modes, or complete task input through the same TypeScript writers and strictly read `PLAN_TEMP`
after every write.

### Lake Score

Display exactly `Lake Score: X/Y recommendations chose complete option`. Count only recommendations in
this run that explicitly offered a complete solution and a shortcut. Do not count the scope mode or normal
TODO choices. This score is session-only, is not a gate, and is not written to the Plan, Plan Direction,
Ledger, Dashboard, or Review Report.

### Final staging check and durable publication

1. Strictly read the complete latest revision:

   ```bash
   bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP" || exit $?
   ```

2. Confirm accepted base changes, the complete seven-field Failure Modes Registry, and complete
   Implementation Tasks are present, with no new second-level heading and no change to Plan identity.
3. Atomically publish the same Plan:

   ```bash
   bun ${PARAX_ROOT}/bin/parax-plan.ts publish-revision "$PLAN_FILE" "$PLAN_TEMP" || exit $?
   bun ${PARAX_ROOT}/bin/parax-plan.ts read-published "$PLAN_FILE" || exit $?
   ```

Retain the successful strict published object as `PLAN_SNAPSHOT`. A failure stops before every later
business record. Never repair the durable Plan with a direct edit, shell redirection, copy, or rename.

### Publish phase tasks

Run the production publisher only after the complete Plan command has reported success:

```bash
bun ${PARAX_ROOT}/bin/parax-phase-tasks.ts publish 'plan-review' "$PLAN_FILE" "$PLAN_FILE" || exit $?
rm -f -- "$IMPLEMENTATION_TASKS_INPUT"
```

The TypeScript publisher strictly reads the supplied complete Plan task source and binds the result to
that exact durable Plan identity. Standalone reviews pass the published Plan as both paths; Autoplan
passes its one staged Plan while phase outputs are still separate. The publisher rejects a missing node
or a task whose `Surfaced by` value names a different planning phase. It owns the SLUG directory,
`tasks-plan-review-{YYYYMMDD}-{HHMMSS}.jsonl` filename, collision allocation, the compact file-level
`phase-complete` record, the task field set and order, LF bytes, one final newline, private mode, the
cross-process family lock, same-directory atomic publication, strict readback, and exact-retry
deduplication. A task row preserves both `effort_human` and `effort_cc` alongside its task
values; phase, Plan, commit, and task count appear once in the file-level record. A successful zero-task run contains only that record with `task_count:0`.
A failed or interrupted publication never exposes a partial consumable JSONL file. Keep
`IMPLEMENTATION_TASKS_INPUT` on failure for diagnosis and remove it only after success.

A failure preserves the published Plan and retained task input so an exact rerun can finish this boundary.

### Persist approved TODOs

Handle proposed backlog work one item at a time. An item the user already decided during this run is not asked again. For an item not yet decided, show the concrete item and ask once for an explicit Add decision or Skip decision. Skip writes nothing. Never batch several independent items behind one approval.

After an explicit Add decision, use the Write tool to create a temporary semantic JSON file with the exact fields and order documented in `${PARAX_ROOT}/docs/TODOS-format.md`. Do not stage formal Markdown. Use a stable `sourceKey` derived from the producing Skill, selected Plan or run identity, and finding identity. Then run:

```bash
bun ${PARAX_ROOT}/bin/parax-todos.ts add "$TODO_INPUT"
```

Consume the returned item ID, state, and `changed` value. An identical open retry is a no-op. Once `Fixed` exists, the semantic fields are immutable: an exact retry is a no-op and changed content stops. A completed identity follows the same immutable rule. Do not hand-edit the formal file or invent another TODO format. This path never completes an item.

Write only the Phase 3 deferrals and later additions the user approved. A failed TODO write stops, reports
the actual error, and does not claim later outputs succeeded.

### Persist the strict Review Ledger transaction

### Ledger write

**PLAN MODE EXCEPTION — ALWAYS RUN:** This command writes review metadata to
the ParaX state root (`${PARAX_STATE_ROOT:-$HOME/.parax}/`) after the selected Plan, phase tasks, and accepted TODOs have been published.

Pass one closed batch object in this exact field order. `planReview` contains the seven main-review
values. Set `outsideVoice` to `null` only when neither Outside Voice produced usable evidence;
otherwise provide exactly `source`, `findings`, `consensus_confirmed`, and
`consensus_disagree`:

```bash
printf '%s' '{"planReview":{"unresolved":N,"critical_gaps":N,"issues_found":N,"mode":"<SCOPE_EXPANSION|SELECTIVE_EXPANSION|HOLD_SCOPE|SCOPE_REDUCTION>","scope_proposed":N,"scope_accepted":N,"scope_deferred":N},"outsideVoice":null}' | bun ${PARAX_ROOT}/bin/parax-review-log.ts write-plan-review "$PLAN_FILE" || exit $?
```

A usable Outside Voice replaces `null` with
`{"source":"<codex+subagent|subagent-only|codex-only>","findings":N,"consensus_confirmed":N,"consensus_disagree":N}`.
Only `codex+subagent` may have non-zero consensus counts; both counts are zero for either
single-source value. The main `issues_found` count excludes Outside Voice findings. All counts are
non-negative integers. Accepted plus deferred scope cannot exceed proposed scope, and `HOLD_SCOPE`
plus `SCOPE_REDUCTION` require all three scope counts to be zero.

TypeScript validates the selected `PLAN_FILE`, derives `type`, `plan`, `phase`, `status`,
`ts`, and `commit`, then atomically writes the main `plan-review` record and optional Plan-bound
`outside-voice` record in one transaction. Main status is `clean` only when both `unresolved` and
`critical_gaps` are zero; otherwise it is `issues_open`. Outside Voice status is `clean` when
`findings` is zero and `issues_found` otherwise. Standalone records never carry `via`, and
`source:"unavailable"` is never persisted.

An exact retry with the same Plan, commit, and semantic values returns the existing records instead
of appending duplicates. Any invalid main or Outside Voice value rejects the whole batch before
publication. Retry a failed write once, then STOP and report the concrete error. Downstream
consumers use the Ledger rather than the Plan report to determine whether Plan Review ran.

Supply `outsideVoice:null` only when neither Outside Voice produced usable evidence. Otherwise supply
exactly `source`, `findings`, `consensus_confirmed`, and `consensus_disagree`. Persisted `source` allows
only `codex+subagent`, `subagent-only`, or `codex-only`; a single usable output requires both consensus
counts to be zero. The one transaction writes the optional Outside Voice record and main Plan Review
record together; an invalid member writes neither.

### Decision Log

After the accepted Plan and strict Plan Review Ledger transaction are published, prepare one branch-scoped
summary of the settled review direction:

```json
{"decision":"Plan review (<MODE>): <SCOPE_SUMMARY>","rationale":"<VERDICT>","alternatives_considered":"<APPROACH_SUMMARY>","scope":"branch","source":"skill","confidence":8}
```

Use the actual mode, accepted scope count or held/reduced scope result, final verdict, and compared
approaches. Then write it best-effort:

```bash
if ! printf '%s' "$DECISION_JSON" | bun ${PARAX_ROOT}/bin/parax-decision.ts write; then
  printf '%s
' 'Decision Log write failed; the published Plan remains valid.' >&2
fi
```

Show the command's actual error when it fails. Do not claim the decision was saved and do not roll back,
block, or invalidate the already published Plan. This summary is the only routine Decision Log entry for
the completed Plan Review; ordinary findings, risks, and tasks stay in their owned outputs.

### Display the Dashboard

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

### Publish the Review Report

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

The Report writer creates the only `## PARAX REVIEW REPORT`. It is terminal in a normal run and remains
immediately before an existing `## PARAX CASE REPORT` on a manual rerun. It does not move or delete CASE.
A Report failure preserves its temporary input and the already published earlier results.

### Capture reusable Learning

_Capture learnings_: if you found a durable, non-generic insight this session, log it:

```bash
printf '%s' '{"type":"TYPE","key":"short-key","insight":"one-line description","confidence":8,"source":"observed","skill":"plan-review","files":["path/to/file"]}' | bun ${PARAX_ROOT}/bin/parax-learning.ts log
```

The command must exit zero before the capture can be reported as complete. A non-zero exit means no record was written: report the exact validation or ledger error and STOP instead of claiming the learning was saved.

**key:** a short lowercase id — lowercase letters, digits, hyphens, and underscores only. It's the dedup id: same key+type supersedes the older entry, so reuse a key to update a prior learning. **Types:** `pattern` (reusable), `pitfall` (avoid), `preference` (user-stated), `architecture` (structural), `tool` (library/framework), `operational` (env/CLI/workflow), `investigation` (root cause finding). **Confidence:** an integer 1-10 (7.5 is rejected) — be honest: an observed pattern you verified in the code is 8-9, an inference you are not sure about is 4-5, an explicit user statement is 10. **Source:** `observed` | `inferred` | `user-stated` | `cross-model` — user-stated and cross-model never decay. **skill:** pre-filled with this skill's name (provenance only — search does not match on it) — keep it as is. **files:** the file paths this learning references — /learn's prune checks, for the learnings it reviews (up to 100), that they still exist and flags the learning as stale when they are deleted; omit if none apply. **The bar:** would this have saved 5+ minutes if a future session
had known it? Below that bar it is filler — one real insight > ten generic notes.

Write a Learning only for a durable, non-generic insight that will help a later session. Ordinary findings,
scope choices, tasks, risks, and Review Ledger values are not Learning records.

### Completion Summary and next review choice

Display the current mode and System Audit summary; every Section's finding or gap count; counts for NOT in
scope, existing implementation, Dream state delta, Error & Rescue, Failure Modes, TODOs, diagrams, stale
diagrams, and unresolved decisions; expansion proposal, accepted, and deferred counts when applicable;
Plan Direction status; Outside Voice as `codex+subagent`, `subagent-only`, `codex-only`, or
`unavailable`; whether Claude and Codex were each usable; consensus counts when both were usable;
Implementation Task count; and the Lake Score.

Use the strict Dashboard to decide which optional next review to show. If the current Plan already has a
fresh engineering review, do not ask for it again. If it does not and `skip_eng_review=false`, strongly
recommend `/parax:plan-eng-review` but do not block or alter this Plan Review's `clean | issues_open`
status. When `skip_eng_review=true`, do not ask about engineering review. Recommend
`/parax:plan-design-review` when `UI_SCOPE=yes`, except in `SCOPE_REDUCTION`. If both apply, present
engineering review first. Always include an option to finish here.

Show options only and do not start another Skill. Finish with `DONE` only after every required boundary
above succeeded; otherwise report the exact completed boundary and actual failure without inventing later
success.
