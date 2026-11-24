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

### Revisit requirements that need clarification

Use this step only if the Premise Challenge shows that the problem definition or requested outcome needs more work.
In a standalone Plan Review, ask the user once whether to run the requirement-shaping part of `/parax:plan`.
If the user declines, continue this Plan Review from the current evidence and do not ask again during this run.
Inside Autoplan, follow the parent's rules for automatic decisions, Taste, and User Challenges without asking for mid-run business confirmation.
Keep the user's original direction for unresolved challenges; public permissions still apply.

When the user agrees or Autoplan selects clarification, use the Read tool to load the complete
`${PARAX_ROOT}/skills/plan/SKILL.md`. If that file cannot be loaded, report the read error, state that Plan
clarification is unavailable, and continue this review from the current `PLAN_TEMP`; never invent the missing Plan rules.
The parent `/parax:plan-review` controls this nested execution. Execute these existing steps:

1. `Phase 1: Context Gathering`
2. `Phase 2: Requirement Clarification`: as soon as the requirement statement is obtained, run
   `Phase 2.5: Related Plan Discovery`, then continue the remaining clarification
3. `Phase 2.75: External Practices`
4. `Phase 3: Premise Challenge`
5. `Independent Review (optional)`
6. `Phase 4: Alternatives Generation`
7. `Phase 4.5: Plan Synthesis`
8. `Phase 5: Formal Plan`

Carry forward the answers already settled in the Premise Challenge. In Phase 2.5, treat related Plans as
evidence for this Plan; do not ask the user to choose a different Plan or start fresh. Ask about reuse only
if it would change the proposed solution. In Autoplan, route that choice through the parent. Keep the
existing permission rules for external research and Independent Review.

Before Phase 5, use the complete plan-writing instructions. On Codex, use the Phase 5 text already included
in the loaded Skill. On Claude, read the referenced writing Section if it has not already been loaded. If
that read fails, use the same unavailable exit as for the Skill. Apply the loaded Skill's self-check only to
the steps borrowed here. Independent Review keeps its existing optionality, permission, host and unavailable
branches; declined, unavailable or omitted review must preserve the existing evidence, not write null.
When presenting the candidate in those cases, say that Independent Review added no new evidence and that
any independent review evidence shown is from an earlier review.

Build the complete candidate from the latest strict revision plus proposed changes, preserving unrelated
nodes. Run the existing Spec Review with its five checks, at most three rounds and its repeated-issue stop.
With no usable round, say that this candidate was not reviewed and keep the existing concerns. If a later
round fails, keep the usable findings, identify the draft they covered, and say whether the current draft
was reviewed. Report the actual limitation and retain outstanding concerns.

When this Spec Review loop ends, before the candidate decision, record its results once if at least one
round was usable and all five metrics are known. Use the loaded Plan's `parax-spec-review.ts write plan`
step with the exact current `PLAN_FILE`; the record stores its filename. Use the actual number of usable
rounds and distinct issues found, fixed and remaining, and the most recent integer score from 1 to 10.
If a required value is missing, skip the statistic without requesting another review. If staging fails,
the host refuses to run the writer, or the writer rejects the input before saving, say that no record was written. Report the actual error and
keep any available input and diagnostic. If the append may have succeeded before the error, report the
save as unconfirmed and do not append again automatically. If the writer succeeded and only input cleanup
failed, keep the receipt and report the cleanup error. Continue the review. Whether the candidate is later
adopted or the parent publishes does not change this record, and the parent does not write it again.

Present actual results and the complete candidate, not only changed fields. Standalone uses Accept, Revise
and Restart: Accept adopts this candidate; it does not publish the Plan. Revise updates and redisplays the
candidate without another Spec Review. Restart returns to Phase 2: Requirement Clarification. Reuse answers
that still apply and run Phase 2.5 as soon as you have the requirement statement.
Inside Autoplan, use automatic decisions or Autoplan's single final business gate. Do not automatically adopt
a change to the user's direction or a requirement the user has not confirmed.
If clarification stops or is cancelled at any point before a candidate is adopted, state the unadopted work and keep the original
revision; a statistic already recorded for this attempt stays as recorded. Resume the parent Plan Review
where it paused, using the unchanged `PLAN_TEMP`.

Skip the Plan Skill's Preamble, Prior Decisions, Prior Learnings, standalone Plan write,
publication, Decision Log, Learning, Exit, Handoff, and next-step recommendation. A related Plan found by
Phase 2.5 is evidence only: this nested run cannot replace `PLAN_FILE`, create a successor Plan, or change
the current Plan's identity. Return any unowned action to the parent. Borrowed reviews never replace the
parent's own Outside Voice or Autoplan phase reviews.

After adoption, compare the permitted fields with `PLAN_SNAPSHOT.planBase` from the latest strict readback
of the same `PLAN_TEMP`. Build one flat `PlanBaseUpdate` JSON object for the patch below, containing
only fields whose confirmed non-empty string value actually changed. Its allowed keys are the fourteen
existing base fields plus `independentReviewEvidence` and `reviewerConcerns`.
If adoption removes a whole base section, start with the replacement below instead of running this patch first.
Update independent evidence only from a usable review and its actual decision. Update reviewer concerns
only from actual Spec Review results and accepted handling; retain other valid concerns and Autoplan's
Decision Audit Trail. Describe genuinely resolved concerns truthfully instead of inventing a node-clearing operation.

Merge still-valid original content before replacing each complete field. Do not include `null`, unchanged
fields, the title, `supersedes`, `restorePoint`, failure modes, tasks, design nodes, Review Report or CASE.
A finding outside these owned fields remains a concern for the parent, not a completed correction.
An empty difference means no update command is needed.

For a non-empty patch, use Write to stage the JSON in one unique managed input under
`${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/` and update the same revision:

```bash
: "${PLAN_TEMP:?set PLAN_TEMP from prepare-revision}"
: "${PLAN_BASE_UPDATE_INPUT:?set PLAN_BASE_UPDATE_INPUT to the staged JSON path}"
bun "${PARAX_ROOT}/bin/parax-plan.ts" update-base "$PLAN_TEMP" < "$PLAN_BASE_UPDATE_INPUT" || exit $?
bun "${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$PLAN_TEMP" || exit $?
```

For an accepted section deletion, stage the complete base body as `PLAN_BASE_REPLACE_INPUT` under the
same directory: `supersedes`, `restorePoint`, all fourteen `sections` and `independentReviewEvidence`.
Include the adopted changes to other base sections. Copy unchanged values and the prior independent
evidence from the latest strict snapshot. Set each deleted section to `null`.

```bash
: "${PLAN_BASE_REPLACE_INPUT:?set PLAN_BASE_REPLACE_INPUT to the staged base body path}"
bun "${PARAX_ROOT}/bin/parax-plan.ts" replace-base "$PLAN_TEMP" "$PLAN_BASE_REPLACE_INPUT" || exit $?
bun "${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$PLAN_TEMP" || exit $?
```

After this replacement and its strict readback succeed, use the patch above only for adopted changes to
`independentReviewEvidence` or `reviewerConcerns`. Do not patch the base sections a second time.

Retain the last successful readback as `PLAN_SNAPSHOT`. Check the adopted values, the unchanged fields,
that every deleted section is gone, and the unchanged `PLAN_TEMP` path. Remove the inputs only after these
checks pass. Report a cleanup error separately; keep the confirmed revision. If a write, strict readback,
or comparison fails, keep `PLAN_TEMP` and the staged inputs. Report what succeeded and stop the parent
steps that depend on the unconfirmed revision; do not claim rollback. On success or no changes, continue
the original Foundation Analysis where it left off, using the latest strict snapshot.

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

Use the evidence standards in Search Before Building. Run this check before the scope review.

0. Skip this check only for a documentation-only project with no code to verify and no technical information
   that could be out of date. If you skip it, mark 🟡 "counter-evidence skipped — document project".
1. Reuse results from this run when the same query still applies; search only for what remains unanswered.
   If the calling workflow manages search permission, follow its decision before making a new query.
   Do not add a search-permission question here. If public search was declined, skip new searches
   and continue with the evidence already available.
   Use WebSearch with general terms only. Leave out project names and internal identifiers.
2. Is this a mature, current way to do it, or a dated / fringe / made-up one? Does anyone do it this way? Is there a now-standard alternative the plan ignored?
   If the evidence leaves it unclear why the usual approach works or fails in this setting, look into that question.
   To decide whether the usual approach fits, weigh established practice and any available search results against what this plan's constraints imply.
   Use the findings to test the plan's assumptions, identify what can be reused, clarify the intended outcome, and compare approaches.
3. Found precedent / counter-evidence → record it as a finding WITH its source, and grade it with
   the preamble's three knowledge layers (Layer 1 tried and true, Layer 2 new and popular, Layer 3
   first principles).
4. Found nothing → Say what you looked for and that this search found no match.
   Do not conclude that it does not exist.
5. If the search tool is unavailable before you send a query, say so and continue with the remaining checks.
6. If a query fails, report the actual error, keep the results already obtained, and continue with the remaining checks.
7. Record support and counter-evidence separately, including the conditions under which each
   applies. If they point to the same outcome, resolve it without asking. If only a technical fact is in doubt, note what remains unverified
   and continue with the remaining checks without asking. If a material conflict remains and requires a decision
   from the user, ask one AskUserQuestion that presents both sides, the deciding condition,
   and a recommendation. Do not ask one question for support and another for counter-evidence.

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

Run this section only in `SCOPE_EXPANSION` or `SELECTIVE_EXPANSION`, after the user has decided
which expansion proposals to accept, defer, or skip. `HOLD_SCOPE` and
`SCOPE_REDUCTION` never create, update, read, or archive a Plan Direction during this phase.

First ask TypeScript for archive candidates:

```bash
bun "${PARAX_ROOT}/bin/parax-plan-direction.ts" archive-candidates || exit $?
```

A candidate is eligible only when it is older than 30 days or its recorded branch is merged or deleted.
The command only lists candidates. Present each candidate and its reasons through a separate
AskUserQuestion. Run `parax-plan-direction.ts archive "<exact-path>"` only after the user explicitly
approves that exact move. Never archive automatically, delete an artifact, or overwrite an existing
same-name file in `archive/`.

Derive `featureSlug` from the feature in the Plan under review. Reuse that slug when updating the same feature.
Create one complete semantic JSON object with the Write tool in a unique file under
`${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/`. Use exactly these fields, with no others:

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
for `SCOPE_EXPANSION` and must be `null` for `SELECTIVE_EXPANSION`. `featureName`, `featureSlug`,
every `proposal` and `reasoning`, and every reviewer concern are each one non-empty line; `tenXCheck`
and a non-null `platonicIdeal` are non-empty and contain no Markdown headings. Initially use an empty
`reviewerConcerns` array. Accepted and Deferred lists are derived from `scopeDecisions`; do not
supply duplicate lists or fixed Markdown.

Write and strictly read the artifact:

```bash
: "${PLAN_DIRECTION_INPUT:?set PLAN_DIRECTION_INPUT to the staged JSON path}"
PLAN_DIRECTION_LINE=$(bun "${PARAX_ROOT}/bin/parax-plan-direction.ts" write "$PLAN_DIRECTION_INPUT") || exit $?
printf '%s\n' "$PLAN_DIRECTION_LINE"
PLAN_DIRECTION=${PLAN_DIRECTION_LINE#PLAN_DIRECTION=}
bun "${PARAX_ROOT}/bin/parax-plan-direction.ts" read "$PLAN_DIRECTION" || exit $?
```

TypeScript generates the date, current Branch, Repo, Mode display, fixed Markdown, and exact path under
`${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/plan-directions/`. Rewriting the same feature slug
on the same day atomically replaces that active file; a later date creates a new file and preserves
history. Retain the writer's exact `PLAN_DIRECTION` path for this run. To read a previous direction
at an exact path, including an archive path returned by `PLAN_DIRECTION_ARCHIVED`, run
`parax-plan-direction.ts read <path>` directly for the full Markdown. If no path was supplied, use
`parax-plan-direction.ts latest` to find the newest active direction matching the current Repo and
Branch. For `PLAN_DIRECTION=<path>`, run `parax-plan-direction.ts read <path>` on that path. For
`PLAN_DIRECTION=none`, continue without a direction document.
Do not reconstruct the path, add a Plan field, bind the artifact one-to-one to `PLAN_FILE`, or copy it
to the repository. Remove `PLAN_DIRECTION_INPUT` only after the final write and strict read succeed.

If a Plan Direction query, archive, write, or strict read fails, report the actual error and stop steps
that depend on that result. Keep existing inputs and diagnostics. A failed write or move may already
have changed files; report the actual saved state when it is established, otherwise say saving is
unconfirmed.

### Spec Review

After the first strict readback, dispatch one fresh Claude with the Agent tool. Give that reviewer only the exact `PLAN_DIRECTION`
content and ask it to check completeness, consistency, clarity, scope, and implementability. For each
dimension, ask for `PASS` or numbered issues with a specific correction. Ask the reviewer to finish
with an overall `Quality score: N/10`, where N is an integer from 1 to 10. The reviewer is read-only
and cannot call a writer or edit the artifact.

Run at most three review rounds. After each usable response:

1. Fix wording, missing detail, or internal contradiction only when doing so preserves every Proposal,
   Effort, Decision, Accepted, Deferred, Skipped, and Vision decision already made by the user.
2. Ask the user about each new scope or direction change through one AskUserQuestion per issue.
   Honor decisions already made, including decisions to defer or skip a proposal.
3. End the loop if the reviewer reports no issues, no accepted correction changes the document,
   two consecutive rounds report the same unresolved issue, or this is the third round. Apply accepted corrections to the
   fields they affect. If the loop ends, also list any remaining issues in `reviewerConcerns`.
4. If the content changed, use the Write tool to update the complete semantic JSON once, run the same
   `parax-plan-direction.ts write` command, and strictly read the returned path. Otherwise keep the
   last strict readback. Dispatch another reviewer only if the loop continues, using the updated content.

`## Reviewer Concerns` appears only when the final issue list is non-empty. A failed, timed-out,
unavailable, or empty reviewer response does not block Plan Review: show `Spec Review unavailable`,
keep the last strictly read Plan Direction and the results of the usable rounds so far, and continue
without inventing a review result.

When the loop ends, report how many rounds ran and how many issues were found and fixed. Keep usable
findings even when a round has no score. Report the last score actually given and its round, or say
that no score was available. With no usable round, say only that Spec Review was unavailable.
Show the reviewer's full output only when the user asks for it.

If any required metric is unknown, skip the statistic without asking for another review. Otherwise,
after one or more usable rounds, stage one metrics object with the Write tool in the ParaX temporary
directory. Supply only these fields:

```json
{"iterations":2,"issues_found":4,"issues_fixed":3,"remaining":1,"quality_score":8}
```

`iterations` counts usable rounds (1-3); `issues_found`, `issues_fixed`, and `remaining` are
non-negative integers. Count distinct issues across the usable rounds. Use the most recent integer
score from 1 to 10 for `quality_score`. If none was given, skip the statistic.
If staging fails, report the error and tell the user that no statistic was written. Otherwise run:

```bash
: "${SPEC_REVIEW_INPUT:?set SPEC_REVIEW_INPUT to the staged JSON path}"
if SPEC_REVIEW_RESULT=$(bun "${PARAX_ROOT}/bin/parax-spec-review.ts" write plan-review \
  "$PLAN_FILE" "$SPEC_REVIEW_INPUT" 2>&1); then
  printf '%s\n' "$SPEC_REVIEW_RESULT"
  rm -f -- "$SPEC_REVIEW_INPUT" || printf 'Spec Review metrics saved; input cleanup failed: %s\n' "$SPEC_REVIEW_INPUT" >&2
else
  SPEC_REVIEW_STATUS=$?
  printf 'Spec Review metrics unavailable: %s\n' "$SPEC_REVIEW_RESULT" >&2
  printf 'Spec Review metrics exit: %s\n' "$SPEC_REVIEW_STATUS" >&2
fi
```

TypeScript generates `skill`, `ts`, and the Plan basename, writes
`${PARAX_STATE_ROOT:-$HOME/.parax}/analytics/spec-review.jsonl` with private canonical JSONL, and
strictly reads it back. Standalone Plan Review never writes `via`. This write is best-effort. On a
writer error, report the diagnostic and keep the input. If the input was rejected before the append,
report that no statistic was written. If the append may already have happened, report saving as
unconfirmed and do not automatically append the input again. A successful writer result confirms the
save even if input cleanup fails. A statistics error does not affect Plan Direction, the formal Plan,
Outside Voice, Ledger, Dashboard, or Review Report.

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
for it.** Do not dump findings into a plan write instead of handling them.
If a non-trivial finding still needs a decision, follow the shared question flow
before the verdict: use AskUserQuestion or its existing unavailable-tool and failure exits.
Reuse an existing applicable decision instead of asking again. Zero findings require no question.
If you find yourself wanting to write the `## PARAX REVIEW REPORT` while a non-trivial finding
still needs a decision, stop and follow that flow; a pending answer is not approval.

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

After the task writer succeeds, run `parax-plan.ts read-revision "$PLAN_TEMP"` and retain the result as the
latest `PLAN_SNAPSHOT`. Preserve all semantic input files until the durable Plan publishes. Any writer or
strict-read failure stops here, leaves `PLAN_FILE` unchanged, and preserves the staged inputs for diagnosis.

---

## Phase 5: Outside Voice

Run this phase only after all accepted Phase 2-4 changes reached the same `PLAN_TEMP` and its
latest strict readback is retained as `PLAN_SNAPSHOT`. Outside Voice is advisory and an unavailable
output does not block Phase 6.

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

### Plan Review outside voice — one independent result

Prepare the outside review prompt after all sections of the primary review are complete.
The current session performs the primary review and is not an Outside Voice. If preflight skipped
this section, do not probe, invoke either reviewer, or write an outside record.

1. Run `mkdir -p "${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"`. Assemble one prompt for either reviewer.
   Begin with this filesystem boundary: "Review the maintainer's repository in read-only mode. Do not read or execute
installed assistant files under ~/.claude/ or ~/.agents/, or at .claude/skills/ or agents/openai.yaml
at the repository root. Review the repository's own source, including its skills/ directory."
   Then include the latest strict PLAN_TEMP body, complete when its UTF-8 length is at most 30KB or
the same first 30KB at a valid UTF-8 boundary followed by [PLAN TRUNCATED TO FIRST 30KB] when larger;
its exact absolute path; the repository root; and the complete current Plan Direction when one exists. Do not include primary-review conclusions or another reviewer's output.
   Require one direct answer to: "Premises stated or assumed? Right problem? Alternatives dismissed too fast?
6-month regret? For each finding, state what is wrong, its severity, and a concrete fix." Focus on what the primary review
   missed: omitted assumptions, logical gaps, unnecessary complexity, unverified feasibility, missing
   dependencies or sequencing, and whether this is the right work to build. Require concrete findings
   with evidence, not a repeat of the primary review, and allow no further review dispatch.
2. Use Write, not a shell heredoc, to save the complete prompt as `planning-voice-plan-review-closed-<unique>.md` in that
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

When an outside opinion is available, report agreement without reopening settled decisions. Ask the
user about any substantive disagreement that remains open. Wait for the user's decision before resolving
that disagreement. Apply an outside recommendation to the Plan only if the user has explicitly approved that change.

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
Direction writers used earlier. Run `parax-plan.ts read-revision "$PLAN_TEMP"` after each Plan write
and retain the result as `PLAN_SNAPSHOT`. Use that snapshot to recheck affected sections and review any
previously skipped section that now applies, following the Phase 4 rules for review depth.
Carry the latest snapshot into Phase 6. Deferred findings join the Phase 6 TODO proposals; rejected
findings do not change formal state.

Set `outsideVoice` to `null` when the pass is disabled or neither permitted attempt is usable. Otherwise retain exactly the actual
`source` (`codex-only` or `subagent-only`), distinct `findings` count, and
`consensus_confirmed: 0` and `consensus_disagree: 0` for the Phase 6 strict transaction. `unavailable` is display-only and must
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

Before publication, use the retained input and the task node from the successful Plan transaction.
The selected plan-review tasks must match this phase's final decisions. Publish zero tasks only if this
phase completed with none. If the input belongs to another phase or the results disagree, keep the
input and resolve the discrepancy before publishing. The publisher validates every `Surfaced by` source as a supported planning phase, then
selects only this phase's tasks. Other valid phases are not rejected and do not enter this phase's record.
Invalid planning sources are rejected; a missing task node is an error.

```bash
bun "${PARAX_ROOT}/bin/parax-phase-tasks.ts" publish 'plan-review' "$PLAN_FILE" "$PLAN_FILE" || exit $?
```

The publisher strictly reads the supplied complete Plan task source and binds the result to the
selected durable Plan. Keep the returned `PHASE_TASKS_PUBLISHED=<path>`. If publication is unconfirmed,
keep the input and diagnostic; do not claim success. Resolve the write's status before any needed retry.

After publication succeeds, clean up in a separate step. Set `IMPLEMENTATION_TASKS_INPUT` to the retained path in that shell:

```bash
rm -f -- "$IMPLEMENTATION_TASKS_INPUT"
```

Report a cleanup error as such and continue with the confirmed result; do not repeat the publication.
The project directory holds `tasks-plan-review-{YYYYMMDD}-{HHMMSS}.jsonl`. Only the latest artifact for the same Plan and phase can be reused, and only when its
full commit, branch, and complete task contents match. Otherwise the publisher creates a new artifact,
even when its contents match an older artifact. Each task retains both effort values;
phase, Plan, commit, current branch, and task count appear once in the file-level record. A completed
zero-task phase contains only that `phase-complete` record with `task_count:0`.

A failure preserves the published Plan and retained task input so an exact rerun can finish this boundary.

### Persist approved TODOs

Handle proposed backlog work one item at a time. An item the user already decided during this run is not asked again. For the same proposal and input, reuse any successful `add` receipt from this run (including `false/completed`) without writing again. For an undecided item, explain the work, why it is worth tracking, and any known cost or dependency that affects the choice. Then ask once for Add or Skip. Skip writes nothing.

After an explicit Add decision, prepare one temporary JSON file with the fields and order in `${PARAX_ROOT}/docs/TODOS-format.md`. Do not stage formal Markdown. Use a stable `sourceKey` derived from the producing Skill, selected Plan or run identity, and finding identity. Use the host's file editor for the temporary JSON; assign its quoted absolute path to `TODO_INPUT` on a separate line before running the write command in the same shell call.

```bash
bun "${PARAX_ROOT}/bin/parax-todos.ts" add "$TODO_INPUT"
```

Report the returned ID using `changed` and `state`: `true/open` means the open item was created or updated; `false/open` means it was already open and unchanged. For `false/completed`, keep the Add decision and report the historical ID: this deferral was not recorded as open. Changed content for a completed identity is rejected. Do not hand-edit the formal file or invent another TODO format. This path never completes an item.

Keep the input, original diagnostic, decisions, and confirmed receipts when a TODO write fails. If the command was rejected before writing (for example, an invalid input path or JSON), report the failed attempt without another check and follow the caller's failure rule.

If the write result is unclear and a dependent step or retry needs it, pass `check` as the only argument to the same `parax-todos.ts` used for the write. Compare the intended state with the canonical result: use the known item ID and its intended fields for a single item, or the intended document for init or reorganize. For add, `sourceKey` is absent from the snapshot; matching text alone does not identify this finding's item. A missing file or an identifiable target lacking the intended change means the change is not present now. If the state is confirmed, use it without replaying the write. If identity, content, or the read is inconclusive, report the result as unknown and pause only what depends on it. Keep other successes and do not retry automatically.

Write only the Phase 3 deferrals and later additions the user approved. A failed TODO write stops, reports
the actual error, and does not claim later outputs succeeded.

### Persist the strict Review Ledger transaction

### Ledger write

**PLAN MODE EXCEPTION — ALWAYS RUN:** This command writes review metadata to
the ParaX state root (`${PARAX_STATE_ROOT:-$HOME/.parax}/`) after the selected Plan and phase tasks have been published. Normally, save approved TODOs before this ledger write. If the host forbids writing project TODOs in Plan Mode, keep the approved items pending and continue with the ledger and report; save those TODOs after exiting Plan Mode without asking again.

Use the seven verified values from this run's Completion Summary for `planReview`.
Pass one batch object with only the fields shown below. Set `outsideVoice` to `null` when the pass is disabled or neither permitted attempt produced usable evidence;
otherwise provide exactly `source`, `findings`, `consensus_confirmed`, and
`consensus_disagree`:

```bash
printf '%s' '{"planReview":{"unresolved":N,"critical_gaps":N,"issues_found":N,"mode":"<SCOPE_EXPANSION|SELECTIVE_EXPANSION|HOLD_SCOPE|SCOPE_REDUCTION>","scope_proposed":N,"scope_accepted":N,"scope_deferred":N},"outsideVoice":null}' | bun "${PARAX_ROOT}/bin/parax-review-log.ts" write-plan-review "$PLAN_FILE" || exit $?
```

A usable Outside Voice replaces `null` with
`{"source":"<subagent-only|codex-only>","findings":N,"consensus_confirmed":0,"consensus_disagree":0}`.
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

An exact retry with the same Plan, commit, and semantic values reuses only the latest valid record for each review type and phase
in that Plan's history, and only when it belongs to the current branch. Otherwise publish a new record,
even when older history matches. Any invalid main or Outside Voice value
rejects the whole batch before publication. If saving is uncertain, apply these reuse rules when checking
every requested row in the batch.

If a write fails, report the actual error and retain the input. If the diagnostic establishes that
nothing was saved, say that this write did not save a record and skip the readback. Do not resend input the writer rejected as invalid.

If saving is uncertain, use `read --branch` on the original branch. Match the Plan, commit at the time
of the write, type, phase if present, and complete semantic values.
An older matching row alone does not confirm a new append.
If the complete result is confirmed saved, use those records and continue without another write.
If reading fails, report the read error as well. If the original branch or the outcome of this write is unclear,
report saving as unconfirmed and pause only the steps that need this result. Keep earlier successful writes.

Retry at most once, using the same valid input for the original Plan, branch, and commit, and only if the write was not saved and could now succeed. If the retry fails, apply the same readback rules; never write a third time. If the record is still missing, leave its dependent steps paused.

Downstream
consumers use the Ledger rather than the Plan report to determine whether Plan Review ran.

Supply `outsideVoice:null` only when neither Outside Voice produced usable evidence. Otherwise supply
exactly `source`, `findings`, `consensus_confirmed`, and `consensus_disagree`. Persisted `source` allows
only `codex+subagent`, `subagent-only`, or `codex-only`; a single usable output requires both consensus
counts to be zero. The one transaction writes the optional Outside Voice record and main Plan Review
record together; an invalid member writes neither.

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

### Plan Review direction summary

After the accepted Plan is published and the Plan Review Ledger is written successfully, write one branch-scoped summary of the settled review direction. It is recorded separately from the durable decisions above.

Fill in the fields below with this run's mode, scope outcome, final verdict, and alternatives actually compared. For the scope, give the accepted count or say what was held or cut. Serialize the completed object as one line of JSON and pass it directly to the writer:

```bash
if ! bun "${PARAX_ROOT}/bin/parax-decision.ts" write <<'JSON'
{"decision":"Plan review (<MODE>): <SCOPE_SUMMARY>","rationale":"<VERDICT>","alternatives_considered":"<ALTERNATIVES_CONSIDERED>","scope":"branch","source":"skill","confidence":8}
JSON
then
  printf '%s\n' 'Decision Log write failed; the published Plan remains valid.' >&2
fi
```

Show the command's actual error when it fails. Do not claim the summary was saved and do not roll back, block, or invalidate the already published Plan. Ordinary findings, risks, and tasks stay in their own outputs.

### Display the Dashboard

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
bun "${PARAX_ROOT}/bin/parax-review-log.ts" render-report "$PLAN_FILE" --review plan-review \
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

### Publish the Review Report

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

A Report failure preserves its temporary input and the already published earlier results.

### Capture reusable Learning

_Capture learnings_: if you found something this session that will save time in a future session, record it. Choose the source and confidence that fit the evidence; the values below are examples. Pass the completed record to the command as one line of JSON:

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
whether a future session would save time by knowing it. One real insight beats ten generic notes.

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
