<!-- AUTO-GENERATED from plan/sections/plan-writing.md.tmpl — do not edit directly -->
## Step 5 — Draft Plan

The requirement survived (or was reframed). Now design the approach and write the plan.

Run:

```bash
bun ${PARAX_ROOT}/bin/parax-todos.ts check
```

Treat exit `0` as the only canonical state and consume the returned `content`, `open`, and `completed` fields. Do not read the returned `target` or root `TODOS.md` directly. Exit `3` with `status: "missing"` is the fixed optional no-data state. Any other exit, malformed JSON, or existing malformed file stops this TODO flow; never treat it as missing or continue from partial content. Completed records are history, not current work.

Do not write, annotate, or complete any item in this mode.

### 5.1 How to do it

How this step runs depends on whether this work has genuine design alternatives — judge that
from the work itself, not from a pre-judged label:

**The work has real alternatives** (typically a new capability where the shape is still open and
several defensible directions exist) — produce them; this is where the decision is made:
B1. Cost of status quo
B2. Smallest independently verifiable unit
B3. Top risks
B4. 2-3 approaches, each with: source / precedent / known issues. Anchor the spread at two poles:
    one **minimal viable** (smallest diff, ships fastest) and one **ideal architecture** (best
    long-term); an optional third can be a creative/lateral take.
B5. State a **recommendation** with a one-line reason, then let the user pick (direction choice —
    implementation alternatives live in the autoplan Concerns). A clear winner is still a choice
    the user makes, not one you make for them.

**Machine gate (alternatives case):** fewer than 2 approaches → stop.
  "I only thought of 1 approach. Think of at least one more: the opposite direction,
  or the simplified version. Two side by side lets you see the difference."
  0 approaches → return to B4.

**There is genuinely one sound path** (a bug has one root-cause fix; a refactor has one target
structure) — do NOT force 2-3 alternatives. State the single path as the Recommended Approach,
SAY WHY it is the only sound one, note the cost of status quo + top risks, and still confirm it
with the user in Step 6.

### Plan Sections

plan.md is the living design doc: /plan writes the initial version,
and downstream reviews — plan-review, plan-eng-review, autoplan — stage a complete revision
when they find problems, then publish it through the shared TypeScript writer. There is no supersede
mechanism and no frontmatter. A standalone plan-review / plan-eng-review / codex run validates and
replaces one `## PARAX REVIEW REPORT` section through the shared plan-artifact writer. It is
terminal without CASE and immediately precedes terminal CASE when one exists.

#### Template sections (plan writes the ones that apply)

| # | Section | Content Source |
|---|---------|---------------|
| 1 | Problem Statement | Step 1 code investigation + Step 2.3 motivation answers (why/cost), merged into narrative |
| 2 | Motivation | Step 2.3 Q1 (why) + Q2 (cost of inaction); what happens if we don't do this |
| 3 | Constraints | Step 2.3 Q3 (scope/red lines) + Step 5.1 design constraints, as prose |
| 4 | Narrowest Wedge | Step 5.1 — the smallest independently shippable slice |
| 5 | Non-goals | Step 2.3 Q3 (explicitly out) + Step 5.1 deferred alternatives; a human-readable boundary for the reader — no skill reads it by name to enforce scope (scope-drift keys on Wedge / Approach / Constraints; it may pick this up only incidentally, when those are absent and it falls back to the full plan body) |
| 6 | Premises | Step 2.3 answers (user-evidenced) + gate evidence table (code-evidenced), each marked ✅ confirmed / ⚠️ revised / ❌ rejected |
| 7 | Recommended Approach | Step 5.1 — chosen direction with rationale; rejected alternatives noted |
| 8 | Risks & Drawbacks | Gate evidence table (Axis C blind spots, Axis A/B falsification attempts) + Step 5.1 top risks |
| 9 | Dependencies | Step 1 code investigation + gate evidence (blocking dependencies); "none" if none |
| 10 | Open Questions | Step 2.3 (vague/unanswered motivation) + gate UNVERIFIABLE claims (Step 3.4); "none" if all settled |

Which skill reads which section is each reader's own business: every downstream
skill's manual declares its own reading list (e.g. implement names the four
sections it consumes; plan-eng-review walks `## Dependencies` and
`## Open Questions` item by item). This file does not keep that registry.

#### Review-appended sections (added later by review skills — NOT written by plan)

| # | Section | When |
|---|---------|------|
| — | Failure Modes | plan-eng-review Step 5.2 |
| — | Implementation Tasks | plan-eng-review Step 5.3 |

#### Outside-Voice section (conditional — written at plan creation only)

`## Independent Review Evidence` is a CONDITIONAL section, NOT part of the plan template
above. It is written exactly once, by /plan Step 6.2, when the second opinion ran during
/plan. Its substance is the second opinion's independent cold read — steelman, key
insight, challenged premise; verbatim or close paraphrase. If the second opinion did NOT
run (disabled / unavailable / skipped), the section is omitted entirely — do not write an
empty one. Later second opinions do not touch it: the standalone reviews present their
outside voice in conversation and persist a `type:"outside-voice"` ledger record;
autoplan's per-phase dual voices persist as `autoplan-voices` ledger records
(audit-trail-only) and surface at the final gate's consensus tables.

CASE is not a substitute for a Success Criteria section or any other plan content. When
/plan-case runs, it appends or replaces one terminal
`## PARAX CASE REPORT` whose flat scenarios are supplementary product-to-development
behavior standards. The plan remains the primary requirement.

#### Write Rules (write → readback)

- For a separate requirement, create a new flat plan under the configured project plan directory
  (Step 6.2). For a correction to the exact active plan, keep its path and publish the complete
  staged revision through `parax-plan-artifact.ts plan-replace`; do not rename or duplicate it.
  The filename convention is `{USER}-{ORIGIN_BRANCH}-plan-{YYYYMMDD}-{HHMMSS}.md`;
  the branch segment records provenance and does not own the project plan.
- Write semantic Plan data only to the temporary JSON path reserved in Step 6.2. New mode starts
  from all-null optional fields; revise mode starts from the one typed `PLAN_SNAPSHOT.planBase` value.
  The model supplies section bodies and optional gate/evidence content only. The production
  `plan-base-replace-staged` command owns `# Plan`, optional lineage, gate headings, all ten base
  headings, independent-review heading, their order and cardinality. It renders into the exact staged
  path returned by preparation. New mode uses a reserved `.md.partial` beside the final plan; revise
  mode uses a unique `plan-revision-<pid>-<uuid>.md` under the ParaX state `tmp/` directory with its
  matching strict baseline sidecar. Never write fixed Plan Markdown or the durable plan path directly.
  Read the complete staged file back and confirm it communicates an identifiable requirement and
  chosen direction as concepts found anywhere in the body, not as a checklist of the ten headings.
  Include the template sections that apply; a section with genuinely nothing to say stays `null` or
  carries an explicit semantic "none" value rather than padded prose. A missing optional heading is
  never "structurally broken".
- After complete readback and user approval, publish through the production TypeScript command:
  `new-publish` creates the reserved new plan, while `plan-replace` validates the complete revision,
  rejects a stale baseline, and atomically replaces the exact existing plan. Never publish with shell
  redirection, `mv`, or another filesystem command.
- Downstream reviews (plan-review, plan-eng-review, autoplan) stage complete Plan revisions as
  needed and publish only through the shared writer. A standalone plan-review / plan-eng-review / codex run replaces the
  `## PARAX REVIEW REPORT`; it is terminal when CASE is absent and immediately precedes
  `## PARAX CASE REPORT` when CASE exists. Autoplan logs reviews to the ledger instead;
  the next standalone review rebuilds the report from that ledger. plan-eng-review also
  maintains Failure Modes and Implementation Tasks.
- If the plan is too thin to identify a requirement or a direction, tell the user it is
  thin and ask whether to revise or keep it — do NOT delete it for missing headings.
  Revise and re-read the staged draft, or publish it only when the user explicitly keeps it.
  A user who walks away leaves no final plan; remove the staged file.

### 5.2 Fill the plan sections

Fill the 10 template sections (the ones that apply) from three sources:

- **[from user]** — the user's own words from Steps 2.1-2.3. Write these directly into the plan.
- **[from code]** — findings from Step 1 code investigation + the gate's evidence table. Write
  these directly. Do NOT ask the user about things the code already answers.
- **[assumption]** — gaps neither source covers. Fill these with your best inference, mark them
  clearly as assumptions.

After filling, review the assumption-tagged sections. For each one, ask:
  "If this assumption is wrong, does the plan change materially?"
  - No → the assumption stands. Do not ask the user.
  - Yes → convert to ONE AskUserQuestion. Present two competing readings + a falsifier.
    "Your situation: A or B?" Max 5 such questions total. Usually 0-3.

If no material assumptions remain, the plan draft is complete. Keep it as the complete input to
Step 6; the publication decision happens once, after staged readback.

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
<!-- parax-decision:planning-phase:plan-draft -->
### completed plan draft — blind and contextual outside voices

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
review it, do not skip it." Then include the full completed plan draft, its path when one exists, and the repository root.
   Include the complete artifacts, not a summary or excerpt. End the block with this phase
   challenge: "Find what the completed draft missed: logical gaps, unstated assumptions,
overcomplexity, feasibility risks, missing dependencies or sequencing issues, and strategic miscalibration.
Ask whether this is the right thing to build at all. Be direct and terse."
3. Write the blind prompt file named `planning-voice-plan-draft-blind-<unique>.md` under that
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
   `planning-voice-plan-draft-contextual-<unique>.md` with the same unique suffix. Label it
   `perspective: contextual`, copy that marked common-base block byte-for-byte, then append a
   `## Contextual Review Context` section containing the authoring context's current findings, the falsification summary,
prior planning decisions, and explicit tensions that still need re-evaluation. Preserve the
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

**Carry usable outside evidence into the plan.** plan.md is not written yet at this step. Do NOT try
to Edit a file that does not exist. Hold the independent cold read in the draft and, when at least
one outside voice returned usable findings, include an `## Independent Review Evidence` section when
Step 6.2 writes plan.md. Capture its steelman, key insight, challenged premise, and which tensions
the user accepted or kept. If `source: unavailable`, do not write an empty section.

Handle proposed backlog work one item at a time. Show the concrete item and ask for an explicit Add decision or Skip decision. Skip writes nothing. Never batch several independent items behind one approval.

After an explicit Add decision, use the Write tool to create a temporary semantic JSON file with the exact fields and order documented in `${PARAX_ROOT}/docs/TODOS-format.md`. Do not stage formal Markdown. Use a stable `sourceKey` derived from the producing Skill, selected Plan or run identity, and finding identity. Then run:

```bash
bun ${PARAX_ROOT}/bin/parax-todos.ts add "$TODO_INPUT"
```

Consume the returned item ID, state, and `changed` value. An identical open retry is a no-op. Once `Fixed` exists, the semantic fields are immutable: an exact retry is a no-op and changed content stops. A completed identity follows the same immutable rule. Do not hand-edit the formal file or invent another TODO format. This path never completes an item.

---

## Step 6 — Confirm and Write

### 6.1 Prepare the semantic draft

Assemble the Plan content data — any gate outcome from Step 4, the applicable ten section bodies from
Step 5, and optional independent-review evidence. Do not assemble fixed Markdown headings or their
order. Step 6.2 writes this semantic data to a temporary JSON input; TypeScript renders the complete
staged Plan. Do not ask a separate approval question before staging. Step 6.3 reads the TypeScript
result before the one publication decision. If the user volunteers a correction while the draft is
being shown, update the semantic data before staging; otherwise continue to 6.2.

### 6.2 Write plan.md

The plan is a project-level requirement artifact. Choose the publication path from Step 0 once:

- **Correct the active requirement in place:** set `PLAN_PUBLICATION_MODE=revise` and
  `PLAN_FILE` to the exact active/user-named plan path. Validate the current artifact and reserve
  a unique staging path without changing the plan:

```bash
# PARAX_PLAN_PREPARE_REVISION_BEGIN
: "${PLAN_FILE:?set PLAN_FILE to the exact revision target selected in Step 0}"
bun ${PARAX_ROOT}/bin/parax-plan-artifact.ts revision-prepare "$PLAN_FILE" "$PLAN_SHA256" || exit $?
# PARAX_PLAN_PREPARE_REVISION_END
```

- **Create a separate requirement:** set `PLAN_PUBLICATION_MODE=new`. The current git branch is
  recorded in the filename only as origin provenance and a discovery hint; it does not own the
  plan. Generate the filename and reserve the new file:

```bash
# PARAX_PLAN_PREPARE_WRITE_BEGIN
bun ${PARAX_ROOT}/bin/parax-plan-artifact.ts new-prepare || exit $?
# PARAX_PLAN_PREPARE_WRITE_END
```

`PLAN: DETACHED_HEAD` printed → STOP: "Detached HEAD — switch to a branch so the plan
filename can retain its origin provenance."

The filename format is `{USER}-{ORIGIN_BRANCH}-plan-{YYYYMMDD}-{HHMMSS}.md`. Creating another
requirement creates another timestamped plan, including on `main` or on the same feature branch.
The files are project alternatives until the active workflow or the user selects one; they are not
automatically a revision chain and the newest file is not automatically authoritative.

Create one transient semantic input after the preparation command:

```bash
PLAN_TMP_DIR="${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"
mkdir -p "$PLAN_TMP_DIR"
PLAN_BASE_INPUT=$(mktemp "$PLAN_TMP_DIR/plan-base.XXXXXXXX.json")
printf 'PLAN_BASE_INPUT=%s\n' "$PLAN_BASE_INPUT"
```

Write exactly one JSON object to `PLAN_BASE_INPUT` with the Write tool. Do not write fixed Plan
headings, ordering, lineage syntax, gate headings, or independent-review headings yourself:

```json
{
  "continues": null,
  "restorePoint": null,
  "gate": null,
  "sections": {
    "problemStatement": null,
    "motivation": null,
    "constraints": null,
    "narrowestWedge": null,
    "nonGoals": null,
    "premises": null,
    "recommendedApproach": null,
    "risksAndDrawbacks": null,
    "dependencies": null,
    "openQuestions": null
  },
  "independentReviewEvidence": null
}
```

The root and `sections` fields are closed and always present. Each semantic body is a string or
`null`; `null` omits that optional node. A body may contain normal Markdown, tables, diagrams, and
third-level headings, but not a first- or second-level heading. TypeScript owns every second-level
Plan node.

- **New mode:** start from the JSON shape above. Set `continues` only to the canonical old Plan
  filename when Related Plan Discovery's Build on choice created this separate requirement. Set one
  optional `gate` as `{"type":"reframe|riskAccepted|unverified","body":"semantic body"}`. Set
  `independentReviewEvidence` only when the outside voice ran.
- **Revise mode:** start from `PLAN_SNAPSHOT.planBase`, change only the accepted semantic values, and
  preserve unrelated values. Do not add lineage or change `continues`. `/plan` does not own the
  report, CASE, Design, Failure Modes, Implementation Tasks, or Decision Audit Trail; the Plan writer
  preserves that machine tail unchanged.

Render the complete staged Plan through TypeScript:

```bash
: "${PLAN_TEMP:?set PLAN_TEMP to the prepared Plan draft path}"
bun ${PARAX_ROOT}/bin/parax-plan-artifact.ts plan-base-replace-staged \
  "$PLAN_TEMP" "$PLAN_BASE_INPUT" || exit $?
```

The writer validates the closed input, writes the fixed `# Plan` title, optional lineage and gate,
ten optional base nodes in canonical order, optional independent-review evidence, and preserves the
existing machine tail. It locks and atomically replaces only `PLAN_TEMP`; it never changes
`PLAN_FILE`. A failure preserves `PLAN_BASE_INPUT`, `PLAN_TEMP`, and any revision baseline for
diagnosis. Correct the semantic JSON and rerun the command; never repair fixed Markdown with Edit.

### 6.3 Readback

Read the staged `$PLAN_TEMP` file back in full. First run
`bun ${PARAX_ROOT}/bin/parax-plan-artifact.ts check "$PLAN_TEMP"`; any invalid generated-section
ordering blocks publication. Confirm the draft is readable and communicates an identifiable
requirement and chosen direction as concepts found anywhere in the body, not a heading checklist.
In revise mode, also confirm the existing report and CASE bodies were not changed by `/plan`.
The 10 sections (Problem Statement, Motivation, Constraints, Narrowest Wedge, Non-goals,
Premises, Recommended Approach, Risks & Drawbacks, Dependencies, Open Questions) are the
writing template: include the ones that apply; a section with nothing to say may be
marked "none" or omitted. A missing heading is never "structurally broken".
- **readback OK** → ask once via AskUserQuestion:
  `Premises confirmed — proceed, revise, or reject? <parax-qid:plan-premises-confirm>`
  - **Accept (recommended)** → publish with the block matching `PLAN_PUBLICATION_MODE` below.
    The exact plan path remains active for downstream reviews and CASE generation.
  - **Revise** → edit semantic values in `$PLAN_BASE_INPUT`, rerun `plan-base-replace-staged`,
    repeat readback, and ask this confirmation again.
  - **Reject** → remove `$PLAN_BASE_INPUT`, `$PLAN_TEMP`, and, in revise mode, its matching
    `$PLAN_BASE`. The current plan stays byte-identical in revise mode; new mode publishes no plan.
- **too thin to identify a requirement or direction** → tell the user it is thin and ask
  whether to revise or keep it. Revise `$PLAN_BASE_INPUT`, rerun the typed writer, and repeat
  readback, or return to the confirmation above if the user explicitly keeps it. Do not reject it
  for missing headings.
- **user walks away** → apply the same staging cleanup as Reject. Revise mode leaves the current
  plan byte-identical; new mode publishes no plan.

**New requirement publication:** run this block only with `PLAN_PUBLICATION_MODE=new` and the
exact final/staged paths printed by Step 6.2:

```bash
# PARAX_PLAN_PUBLISH_BEGIN
: "${PLAN_PUBLICATION_MODE:?set publication mode}"
[ "$PLAN_PUBLICATION_MODE" = "new" ] || { echo "PLAN: WRONG_PUBLICATION_MODE"; exit 1; }
: "${PLAN_FILE:?set PLAN_FILE to the path printed by Step 6.2}"
: "${PLAN_TEMP:?set PLAN_TEMP to the path printed by Step 6.2}"
bun ${PARAX_ROOT}/bin/parax-plan-artifact.ts new-publish "$PLAN_FILE" "$PLAN_TEMP" || exit $?
if [ -n "${PLAN_BASE_INPUT:-}" ]; then rm -f -- "$PLAN_BASE_INPUT"; fi
# PARAX_PLAN_PUBLISH_END
```

**Current requirement revision:** run this block only with `PLAN_PUBLICATION_MODE=revise` and
the exact current/staged paths printed by Step 6.2:

```bash
# PARAX_PLAN_REVISION_PUBLISH_BEGIN
: "${PLAN_PUBLICATION_MODE:?set publication mode}"
[ "$PLAN_PUBLICATION_MODE" = "revise" ] || { echo "PLAN: WRONG_PUBLICATION_MODE"; exit 1; }
: "${PLAN_FILE:?set PLAN_FILE to the exact revision target}"
: "${PLAN_TEMP:?set PLAN_TEMP to the staged complete revision}"
: "${PLAN_BASE:?set PLAN_BASE to the baseline record printed by Step 6.2}"
[ -f "$PLAN_FILE" ] && [ -f "$PLAN_TEMP" ] && [ -f "$PLAN_BASE" ] || { echo "PLAN: REVISION_STATE_INVALID"; exit 1; }
bun ${PARAX_ROOT}/bin/parax-plan-artifact.ts plan-replace "$PLAN_FILE" "$PLAN_TEMP" "$PLAN_BASE" || exit $?
if [ -n "${PLAN_BASE_INPUT:-}" ]; then rm -f -- "$PLAN_BASE_INPUT"; fi
printf 'PLAN_REVISED=%s\n' "$PLAN_FILE"
# PARAX_PLAN_REVISION_PUBLISH_END
```

A revision keeps the filename, validates the staged complete plan, and replaces that one file once.
After it publishes, the old planning-review and CASE runs are historical only: rerun every affected
planning review and then `/plan-case` before `/implement`.

### 6.4 (Optional) Learnings

Only if this session produced a durable insight (see Capture learnings below).

### 6.5 Exit

plan.md passed readback and the user approved it. The plan file on disk is the project-level
artifact; this workflow keeps its exact path. Later skills use that active/user-named path first,
then the shared project locator only when no exact path is available.
