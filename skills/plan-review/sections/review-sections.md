<!-- AUTO-GENERATED from plan-review/sections/review-sections.md.tmpl — do not edit directly -->
## Step 2 — Seven-dimension Audit

**Copy this checklist into your response. Tick each box as you finish.**
**You MUST NOT move to verdict with any box unticked.**

### Dimension checklist

- [ ] **① Direction** — Is this a real problem or a guessed one? Does the plan
  cite user evidence (bug reports, support tickets, user interviews, analytics)?
  Is there a fundamentally simpler path to the same outcome — something the plan
  didn't consider because it was too deep in its own framing?
  MUST cite the specific sentence(s) from plan.md that establish the problem.
  If the problem is inferred rather than observed, flag that explicitly.

  **Falsification gate awareness:** if plan.md contains an evidence table from
  plan Step 3 (the falsification gate), start there. Claims with SURVIVED verdict
  already passed adversarial verification — do NOT re-verify them. Claims tagged
  UNVERIFIABLE were deferred to the user as premise questions — check whether
  the user's answers appear in the plan body. Focus your review on what the gate
  COULD NOT verify: user-reported evidence quality, external claims, inferred
  pain, and whether the direction conclusion follows from the evidence.

- [ ] **② Premises** — Cross-check Step 1's premise classification. Read the
  Premise Gate output (confirmed/revised/rejected counts from Step 1); verify
  every claim in Problem and Approach is accounted for. Catch any premise Step 1
  missed (unstated assumptions, claims passed without evidence). Use Step 1's
  classification rules. Unstated assumptions that
  the plan takes for granted ("we already have a database," "the API is fast")
  count too — name them.

- [ ] **③ Scope** — What are we building AND what are we explicitly NOT building?
  The boundaries must be written down. MUST quote the exact text that defines
  scope. If boundaries are absent: flag as a finding. Track scope negotiation
  explicitly:
  - **proposed** — expansions surfaced during review (N items)
  - **accepted** — added to plan (N items; each with one-line rationale)
  - **deferred** — moved to TODOs or future work (N items; each with one-line
    rationale)
  - **held** — original scope unchanged (record as "held" when no changes
    were accepted or deferred)
  Scope creep detection: any file or work item described in the plan that is
  unrelated to the stated problem → flag under this dimension.

- [ ] **④ Alternatives** — judged by whether THIS work has genuine alternatives,
  read from the plan body (the problem + the `## Recommended Approach (includes rejected alternatives)` section), not
  from a stored label.

  **Work with real alternatives** (a new capability where the product or requirement direction is
  open — several defensible outcomes exist) — require ≥2 genuine alternatives. Are they real, or is
  one a strawman? Compare product-level choices: (a) doing nothing, (b) a narrower user outcome,
  and (c) a fundamentally different user-facing workflow or requirement direction. MUST name each
  alternative considered and why it was rejected or deferred. If every alternative looks like a
  weaker version of the chosen direction, the plan has not done real tradeoff analysis — flag the
  missing category. For each: record accepted / rejected (with reason) / deferred (with criteria for
  revisiting). Two should anchor the outcome range — one minimal viable result and one more complete
  product result — with equal evidentiary weight. Flag it if the plan defaulted to the smaller one
  just because it is smaller, with no case made on the goal.

  Do not choose concrete libraries, helpers, platform primitives, or dependency mechanisms here;
  those implementation choices belong to plan-eng-review after the product direction is settled.

  **Work with one sound path** (a bug has one root-cause fix; a refactor has one
  target structure) — a single path is correct BY DESIGN. Do NOT flag the absence of a
  second alternative, a missing "ideal architecture" pole, or a single-entry
  `## Recommended Approach (includes rejected alternatives)` — that is what /plan prescribes, not a defect. Judge
  instead that the ONE path is the right one: the root-cause fix and not a symptom
  patch, or a structure-only target with behaviour preserved. Flag ONLY if a
  genuinely cheaper/safer alternative was overlooked, and then cite it concretely.

- [ ] **⑤ Consistency** — Do the plan's sections describe one coherent plan?
  Cross-check ONLY sections that exist at this point in plan-review. Failure Modes are written later
  by plan-eng-review; this review's Implementation Tasks are synthesized in Step 4.2 after the audit.
  Neither is available here, so do not chase them. Quote both sides of any contradiction. Check: Problem says X is the root
  cause, but Recommended Approach solves Y. Check: the goal in Problem Statement
  describes behaviour the Approach does not produce. Check: Recommended Approach
  reaches past a stated Constraint or the Narrowest Wedge (silent scope broadening).
  Check: a dependency the Approach relies on is missing from `## Dependencies`, or a
  listed dependency no approach uses.

- [ ] **⑥ Wording** — Can every promise be verified? "Make it faster" is not
  verifiable. "From 2 hours to 5 minutes" is (IEEE 29148 standard).
  Quote any unverifiable promise. Check every goal and premise in plan.md: does it
  name a specific, measurable outcome? Check every "should" / "must" /
  "will" statement in the Approach: can someone who didn't write the plan
  determine whether it was achieved? Verifiability is binary — a statement
  either names a measurable outcome or it doesn't.

- [ ] **⑦ Completeness** — Does the plan account for the user-visible requirement cases beyond
  the happy path? This dimension owns missing product behavior; technical rescue and test mechanics
  belong to plan-eng-review. A plan that handles only the success case is incomplete (IEEE 830: a
  spec must respond to all realizable input classes, including invalid inputs). Walk the plan and
  check whether it addresses:
  - **invalid / malformed input** — empty, out-of-range, wrong-type, missing fields
  - **failure paths** — the thing it depends on is down / errors / times out
  - **boundary cases** — zero items, one item, the maximum, concurrent access
  For each gap, quote the plan section that should have covered it and name what is missing.
  **Boundary with ③ Scope:** this dimension flags only cases the plan never mentions (a real
  omission). A case the plan *explicitly* declares out of scope ("this round does not handle X")
  is a scope decision — that belongs to ③, do NOT double-report it here.

### Evidence rule

- Every finding MUST quote the specific sentence from plan.md that triggered it.
- "Looks fine" / "Seems reasonable" is NOT a finding — it is a skipped
  evaluation. If you cannot articulate what is wrong AND cite the plan text,
  do not log a finding.
- For Direction findings: the plan sentence PLUS the counter-evidence (code
  path, doc URL, data point) that contradicts or strengthens it.
- Confidence < 5 → suppress to appendix only. These are hunches, not findings.
- Confidence ≥ 7 → gate on severity: HIGH severity + confidence ≥ 7 = FAIL.
- If you find yourself wanting to write a finding without a plan quote, stop —
  you are reviewing your own inference, not the plan.

### Finding format

`[SEVERITY] (confidence: N/10) <dimension> — <description>`
Quote: "<exact plan.md sentence>"

### Mandatory outputs (regardless of findings)

- **Premise Gate**: confirmed N · revised N · rejected N (from Step 1)
- **Scope negotiation**: proposed N / accepted N / deferred N (from ③ Scope)
- **NOT in scope**: work considered and explicitly deferred, with one-line
  rationale per item.
- **What already exists**: existing work / documents / code that already
  partially solve sub-problems. Cite file paths or artifact names.

---

## Step 2.5 — Counter-evidence (falsification)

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

Aim it at claims the plan presents as industry fact ("the standard approach is X,"
"everyone uses Y," "Z is the best practice") — those are the ones a targeted search can test.
Grading source strength (Layer 1/2/3, citation form) remains the preamble's Search Before Building;
do not re-grade it here. For claims the Plan falsification gate already settled, reuse that result.
For an uncovered, stale, or newly challenged claim, record the strongest support the search surfaces
and the strongest counter-case before deciding whether the conclusion still follows.

Fold what you find into the Direction, Premises, and Alternatives findings before writing
the verdict:
- **Contradicted** → "plan claims X is standard, but industry evidence shows Y is now
  dominant" (cite the source URL).
- **No precedent found in this search** → a signal, not a proof: the approach may be
  novel, niche, differently named — or fabricated. Surface it for the user to confirm it
  is intended; do not report it as "no precedent exists".

---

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
<!-- parax-decision:planning-phase:plan-review -->
### plan review — blind and contextual outside voices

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
   challenge: "Premises stated or assumed? Right problem? Alternatives dismissed too fast?
6-month regret? For each finding, state what is wrong, its severity, and a concrete fix."
3. Write the blind prompt file named `planning-voice-plan-review-blind-<unique>.md` under that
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
   `planning-voice-plan-review-contextual-<unique>.md` with the same unique suffix. Label it
   `perspective: contextual`, copy that marked common-base block byte-for-byte, then append a
   `## Contextual Review Context` section containing the primary plan-review findings, prior planning summaries available to
this phase, and explicit tensions that still need re-evaluation. Preserve the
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
echo '{"type":"outside-voice","ts":"'"$(date -u +%Y-%m-%dT%H:%M:%SZ)"'","status":"clean|issues_found","source":"codex+subagent|codex-only|subagent-only|unavailable","phase":"plan-review","consensus_confirmed":N,"consensus_disagree":N,"commit":"'"$(git rev-parse --short HEAD)"'"}' | bun ${PARAX_ROOT}/bin/parax-review-log.ts write
```

`status` is `clean` only when no unresolved finding remains. When running under autoplan,
skip this record because autoplan owns its phase records.

---

## Step 3 — Verdict Gate

**BLOCKING: You MUST pass this gate before writing the `## PARAX REVIEW REPORT`.**

- [ ] ALL 7 dimension boxes ticked above → proceed
- [ ] Any box unticked → go back, complete the missing dimension, re-check
- [ ] Premise Gate counted (confirmed + revised + rejected) → proceed
- [ ] Scope negotiation tracked (proposed / accepted / deferred) → proceed
- [ ] Completeness walked (invalid input / failure paths / boundary cases) → proceed
- [ ] 0 findings across all dimensions → verdict = **PASS**
- [ ] Any finding with confidence ≥ 7 AND severity = HIGH → verdict = **FAIL** (check this BEFORE PASS_WITH_CONCERNS)
- [ ] Findings exist, none meeting FAIL criteria, all with confidence ≥ 5 → verdict = **PASS_WITH_CONCERNS**
- [ ] Confidence < 5 findings properly suppressed to appendix (not in main report)

If the gate fails: go back to the unchecked dimension, evaluate it, return here.
Max 2 retries. After 2 retries with unresolved gaps → FAIL with note "dimension(s)
unevaluated".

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

## Step 4 — Write findings to plan.md

### 4.1 Edit plan body sections directly

The plan-review's substance is direction/scope/premise work. Edit the plan body
sections directly when findings demand a change (e.g. revise a premise, add a
constraint, narrow the wedge). This is what "plan.md is the living design doc"
means — reviews edit it in place.

The `## PARAX REVIEW REPORT` is written from the ledger by the Plan File Review Report
step below — do not hand-write it here. It is terminal when CASE is absent and immediately
precedes the terminal `## PARAX CASE REPORT` when CASE is present.

### 4.2 Write `## Implementation Tasks` into the plan body and emit the phase artifact

After every accepted body edit is complete, synthesize only the build-actionable work that this
plan-review produced. Rejected and deferred findings do not become current implementation tasks.

Synthesize findings into build-actionable tasks. Write the markdown list into plan
body AND emit a JSONL artifact that /autoplan can aggregate. Place the section before the
first existing tail heading: `## Decision Audit Trail`, `## PARAX REVIEW REPORT`, or
`## PARAX CASE REPORT`; when none exists, append it at end of file.

**Markdown section** (write into plan body):

```markdown
## Implementation Tasks
Synthesized from this review's findings. Each task derives from a specific
finding above. Run with Claude Code or Codex; checkbox as each task lands.

- [ ] **T1 (P1)** — <component> — <imperative title>
  - Surfaced by: <dimension name> — <specific finding text>
  - Files: <paths to touch>
  - Verify: <test command or manual check>
```

Rules: P1 blocks ship — /review's completion audit marks an unfinished P1 as
NOT DONE (a blocking finding at its verdict gate), and /ship's plan-completion
audit re-checks it at delivery; P2 should land on this branch; P3 is a
follow-up TODO. If a
finding produced no actionable task, do not invent one. If a section had zero
findings, emit `_No new tasks from <section>._`

**JSONL artifact** (always write, even if zero tasks). Every record carries the exact
selected plan basename so `/autoplan` cannot mix artifacts from another plan in the same
project. `/autoplan` reads this file to aggregate across phases. Build each line with `jq -nc` so titles and source
findings containing quotes, newlines, or backslashes serialize cleanly — never use
hand-rolled `echo` / `printf`.

Compute run identifiers and the exact task count once and run this entire block in one Bash
invocation. Set `TASK_COUNT` to the number of task records, then repeat the marked `jq -nc`
command once per task. All records first go to a hidden temporary file; only the final `mv`
makes the completed run visible to `/autoplan`:

```bash
set -e
if ! command -v jq >/dev/null 2>&1; then
  echo "TASKS: jq is unavailable; skipping JSONL artifact" >&2
  exit 0
fi
: "${TASK_COUNT:?set TASK_COUNT to the exact non-negative task count}"
case "$TASK_COUNT" in ''|*[!0-9]*) echo "TASKS: TASK_COUNT must be a non-negative integer" >&2; exit 1 ;; esac
: "${PLAN_FILE:?set PLAN_FILE to the exact selected plan path}"
PLAN_BASE=$(basename -- "$PLAN_FILE")
RUN_ID="$(date -u +%Y%m%dT%H%M%SZ)-$$"
COMMIT=$(git rev-parse HEAD 2>/dev/null || echo unknown)
BRANCH=$(bun ${PARAX_ROOT}/bin/parax-slug.ts branch "$(git branch --show-current 2>/dev/null || echo unknown)")
SLUG=$(bun ${PARAX_ROOT}/bin/parax-slug.ts 2>/dev/null || echo unknown)
TASKS_DIR="$HOME/.parax/projects/$SLUG"
mkdir -p "$TASKS_DIR"
TASKS_FILE="$TASKS_DIR/tasks-plan-review-$(date +%Y%m%d-%H%M%S).jsonl"
TASKS_TMP=$(mktemp "$TASKS_DIR/.tasks-plan-review.XXXXXX")
trap 'rm -f -- "$TASKS_TMP"' EXIT
trap 'exit 130' HUP INT TERM
jq -nc \
  --arg phase 'plan-review' --arg plan "$PLAN_BASE" --arg run_id "$RUN_ID" --arg branch "$BRANCH" --arg commit "$COMMIT" \
  --argjson task_count "$TASK_COUNT" \
  '{kind:"phase-complete",phase:$phase,plan:$plan,run_id:$run_id,branch:$branch,commit:$commit,task_count:$task_count}' \
  >> "$TASKS_TMP"
# PARAX_TASK_RECORD_BEGIN
# Repeat ONE jq invocation per task; substitute the shell vars per task
# (TASK_ID, PRIORITY, COMPONENT, FILES_JSON='["path"]', TITLE, SOURCE_FINDING, VERIFY).
jq -nc \
  --arg phase 'plan-review' \
  --arg plan "$PLAN_BASE" \
  --arg run_id "$RUN_ID" \
  --arg branch "$BRANCH" \
  --arg commit "$COMMIT" \
  --arg source_id "$TASK_ID" --arg priority "$PRIORITY" --arg component "$COMPONENT" \
  --argjson files "$FILES_JSON" --arg title "$TITLE" \
  --arg source_finding "$SOURCE_FINDING" --arg verify "$VERIFY" \
  '{kind:"task",phase:$phase,plan:$plan,run_id:$run_id,branch:$branch,commit:$commit,source_id:$source_id,priority:$priority,component:$component,files:$files,title:$title,source_finding:$source_finding,verify:$verify}' \
  >> "$TASKS_TMP"
# PARAX_TASK_RECORD_END
# With zero tasks, set TASK_COUNT=0 and omit the marked task record block.
mv -- "$TASKS_TMP" "$TASKS_FILE"
trap - EXIT HUP INT TERM
```

An interruption before `mv` leaves no consumable `tasks-*.jsonl`; a SIGKILL may
leave a hidden `.tasks-*` file, which the aggregator ignores. The final rename publishes one
phase-complete record plus every task from that run. A completed zero-task run is a one-line
artifact with `task_count:0`, so it can supersede an older non-empty run.
`jq` not installed → the block warns and skips the JSONL artifact; never hand-roll JSONL.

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
echo '{"type":"plan-review","plan":"<basename>","ts":"<ISO-8601>","status":"<clean|issues_found>","unresolved":N,"issues_found":N,"commit":"<short-sha>"}' | bun ${PARAX_ROOT}/bin/parax-review-log.ts write
```

Substitute every placeholder from this run's actual findings:
- `plan` — the plan-file basename this review ran against (a plan review always
  has one; downstream scopes records to their plan by this field).
- `ts` — current ISO-8601 datetime.
- `status` — "clean" if 0 unresolved decisions AND no blocking findings remain; otherwise "issues_found".
- `unresolved` — count of open decisions the user has not resolved.
- `issues_found` — total findings this round, including fixed ones.
- `commit` — output of `git rev-parse --short HEAD` (downstream compares it
  against the then-current HEAD to detect repository changes).
- `via` — omit it: a run through this instruction is a standalone run, and absence
  of `via` means standalone. Reviews dispatched by autoplan are logged by autoplan's
  own block, which tags them `"via":"autoplan"`; the dashboard shows the tag when present.
- `risk_accepted` (optional; only when the user knowingly accepts a risk without
  fixing): `{by, reason, mitigations}`. `status` stays `issues_found` (the finding
  is real); this block records a gated acceptance so downstream sees controlled risk.

parax-review-log write validates the JSON and requires planning-review records to carry a valid
plan basename before appending. All substituted fields remain this instruction's job.

Write fails -> retry once. Still fails -> stop and tell user the ledger was not
written. Downstream skills read the ledger record (not the REPORT) to decide
whether a review has run; an unlogged review equals an un-run review, regardless
of what the REPORT says.

## Review Status

After writing the review record, read the ledger and print a status table:

```bash
bun ${PARAX_ROOT}/bin/parax-review-log.ts read
```

The output is JSON records followed by a `---HEAD---` marker and the current HEAD
commit hash. Parse the records BEFORE the marker as the ledger; take the line AFTER
it as the current HEAD (the staleness check below needs it — do not shell out for it
again).

**Which records feed which row.** Records carry a `plan` field only when the review
was bound to a plan:
- `review` / `plan-review` / `plan-design-review` / `plan-eng-review` — scope to the CURRENT plan: keep only
  records whose `plan` matches the current plan's basename. (Records from a different
  plan on the same branch, and standalone records with `plan: "none"`, are excluded —
  the basename is what prevents cross-plan misattribution.)
- `design-review` — with a current Plan, keep only rows whose `plan` matches it; without a
  current Plan, keep only branch-scoped rows with no Plan binding. Preserve the exact audit/report
  pointer in the displayed row.
- `design-review-lite` / `adversarial-review` / `outside-voice` — these carry NO `plan`
  field; they are branch-scoped by nature. Take the most recent per type on this branch.

Then take the most recent record per type from the set you just scoped, and ignore
records older than 7 days.

The outside-voice row is informational — it never affects the verdict below.
The `plan-design-review`, `design-review`, and `design-review-lite` rows are separate,
informational Design evidence. None grants ship clearance, replaces `plan-eng-review`, or replaces
the plan-scoped code `review` row.
`codex-review` records are advisory, not a pipeline phase — they get no table row here;
the plan file's `## PARAX REVIEW REPORT` (written below) re-surfaces them via its Codex
Review row and CODEX line.

**Source attribution:** If the most recent record for a type has a `via` field,
append it to the status label in parentheses. Example: `plan-review` with
`via:"autoplan"` shows as "clean (via autoplan)". Records without a `via` field
are standalone runs — show the bare status.

Note: `autoplan-voices` records are audit-trail-only (forensic cross-voice
consensus data). They get no table row and no consumer gates on them.

```
+====================================================================+
|                         REVIEW STATUS                              |
+====================================================================+
| Review        | Runs | Last Run            | Status    | Stage     |
|---------------|------|---------------------|-----------|-----------|
| plan-review        |  1   | 2026-03-16 15:00    | clean     | plan      |
| plan-design-review |  1   | 2026-03-16 15:01    | clean     | plan(info)|
| plan-eng-review    |  1   | 2026-03-16 15:02    | clean     | plan(code)|
| design-review      |  1   | 2026-03-16 16:00    | issues    | rendered  |
| design-review-lite |  1   | 2026-03-16 16:08    | clean     | static    |
| review        |  1   | 2026-03-16 16:10    | clean     | post-impl |
| adversarial   |  1   | 2026-03-16 16:05    | clean     | always    |
| outside-voice |  1   | 2026-03-16 15:01    | clean     | plan      |
+====================================================================+
| VERDICT: CLEARED — clean review; plan and optional CASE accepted |
+====================================================================+
```

**Verdict (two states): CLEARED / NOT CLEARED — clearance for /ship. /review grants
clearance; /ship delivers (merge base, version, push, PR).**
Judge from the raw records you parsed above — no derived fields, no pre-computed verdict:

Before judging a plan-scoped review row, determine whether the current selected plan has an
embedded CASE by running `parax-plan-artifact.ts case-read` against that exact plan. Exit 0 means
CASE is present; validate the same plan with `parax-case-validate.ts` before using the review row.
Exit 3 means absent. Any other result or validation failure means the plan artifact is unreadable or
invalid and therefore NOT CLEARED. Do not look for a separate case file.

- **CLEARED** — the most recent plan-scoped `review` record has `status: "clean"`, is
  within 7 days, its `commit` matches the current HEAD from the `---HEAD---` trailer,
  AND — when CASE is present — its non-empty `cases` array has one entry per scenario with
  both `implemented: true` and `asserted: true`. The branch is cleared for /ship.
- **NOT CLEARED** — anything else. Say which:
  - no `review` record for this plan → the plan still needs review;
  - the most recent one is `issues_found` → blocking findings remain;
  - it is older than 7 days → stale by time;
  - **its `commit` is not the current HEAD** → code landed after that review; what it
    cleared is not what is on the branch now. A clean review of an older commit does not
    clear the commits that followed it.
  - **some `cases` entry has `implemented: false`** → a scenario the plan asked for was
    never built. Name each one by its `id`. `status: "clean"` does not cover this: that
    field reports whether the code that EXISTS has findings, so a scenario nobody wrote
    produces no finding at all.
  - **some `cases` entry has `asserted: false`** → the scenario was built but no test
    fails when its Then is broken. Name each one by its `id`. Shipping it means the
    behaviour is unguarded from the next commit onward.

  A record with no `cases` field is allowed only when the selected plan has no embedded CASE.
  When CASE exists, a missing or empty `cases` array is NOT CLEARED: the required scenario walk
  did not happen. CASE absence never waives the full-plan review; that remains primary.

  List what the plan still needs (plan-review / plan-eng-review at the plan stage; review to clear).

**Standalone reviews grant no plan-scoped clearance.** A `review` record with `plan: "none"`
is an audit trail — it never produces CLEARED (this verdict is plan-scoped; a plan-less
/ship run relies on its own pre-merge review instead). If every `type: "review"` record on
this branch is standalone, render "VERDICT: NOT CLEARED — no plan-scoped review on this
branch."

**Staleness detection:**
After displaying the table, check whether any shown review may be stale:
- For each row whose record has a `commit` field: compare it against the HEAD you read
  from the `---HEAD---` trailer. If they differ, count the commits since:
  `git rev-list --count <stored-commit>..HEAD`.
  Display: "Note: {type} review from {date} may be stale — {N} commits since review."
- For records without a `commit` field (legacy rows): display "Note: {type} review from
  {date} has no commit tracking — consider re-running for accurate staleness detection."
- If every shown record matches the current HEAD, display no staleness notes.

## Plan File Review Report

After the ledger has been read back in the step above (the Review Status dashboard
in the plan reviews, or this skill's own ledger-read step), also update
**plan.md** itself so review status is visible to anyone reading the plan.

### Detect the plan file

1. Use the exact project plan this run already selected (the active/user-named path or the
   shared locator's safe selection).
2. If this invocation never located one (e.g. a consult against a diff with no
   plan), skip this section silently — not every review runs against a plan.

### Generate the report

Read the review log output you already have from the ledger-read step above.
Parse the JSON array output (the records before `---HEAD---`). Each review
type logs different fields:

- **plan-review**: `status`, `unresolved`, `issues_found`, `commit`
  → Findings: "{issues_found} issues"
- **plan-design-review**: `status`, `unresolved`, `issues_found`, `visual_status`,
  `design_review_run_id`, `approved_mockup_run_ids`, `commit`
  → Findings: "{issues_found} issues, visual {visual_status}, {approved_mockup_run_ids.length} approved runs"
- **plan-eng-review**: `status`, `unresolved`, `critical_gaps`, `issues_found`, `commit`
  → Findings: "{issues_found} issues, {critical_gaps} critical gaps"
- **review** (diff-scoped code review; can occupy the Eng Review row as "(DIFF)"):
  `status`, `issues_found`, `critical`, `informational`, `quality_score`, `commit`
  → Findings: "{issues_found} issues, quality {quality_score}/10"
- **codex-review**: `status`, `gate`, `findings`, `findings_fixed`
  → Findings: "{findings} findings, {findings_fixed}/{findings} fixed"

All fields needed for the Findings column are present in the ledger records.
For the review you just completed, you may use richer details from your own findings
in this conversation. For prior reviews, use the JSONL fields directly — they contain
all required data.

Produce this markdown table:

\`\`\`markdown
## PARAX REVIEW REPORT

| Review | Trigger | Why | Runs | Status | Findings |
|--------|---------|-----|------|--------|----------|
| Plan Review   | `/plan-review`        | Direction, premises, scope      | {runs} | {status} | {findings} |
| Design Review | `/plan-design-review` | UI/UX decisions and mockups     | {runs} | {status} | {findings} |
| Eng Review    | `/plan-eng-review`    | Implementation contract, tests | {runs} | {status} | {findings} |
| Codex Review | `/codex review`    | Independent 2nd opinion        | {runs} | {gate}  | {findings} |
\`\`\`

**Plan Review row** — aggregate `type:"plan-review"` entries for the current plan
basename. **Design Review row** — aggregate `type:"plan-design-review"` entries for the
current plan basename and show `visual_status` separately from the overall status.
**Eng Review row** — first scope both types to the current plan basename
(exclude `plan:"none"` and other plans' records — the same rule the Review Status
verdict uses), then show whichever is more recent between `type:"plan-eng-review"`
and `type:"review"` (the diff-scoped code review), appending "(PLAN)" or "(DIFF)" to
the status to distinguish. **Codex Review row** — aggregate `type:"codex-review"` entries for this
branch (codex records carry no plan field — a consult against a diff has no plan;
scoping by branch keeps the row visible). Render the `gate` field (PASS | FAIL |
advisory) in the Status column.

Below the table, add these lines. **CODEX** and **CROSS-MODEL** are optional (omit when
empty); **VERDICT** is always present:

- **CODEX:** (only if codex-review ran) — one-line summary of codex findings
- **CROSS-MODEL:** (only if both Claude and Codex reviews exist) — overlap analysis
- **VERDICT:** list reviews that are CLEAR (e.g., "Plan + Eng CLEARED — ready to implement").
  If Eng Review is not CLEAR, append "eng review required".

**Unresolved-decisions status (MANDATORY — never omitted; the report's final non-whitespace
line).** After VERDICT, end the report (content under the `## PARAX REVIEW REPORT`
heading — a bold label, never a new `## ` heading; exempt from the "omit when empty"
rule) with exactly one: the exact unbolded line `NO UNRESOLVED DECISIONS` (a bolded one
does NOT count), OR a `**UNRESOLVED DECISIONS:**` header + one bullet per open item
(last bullet = final line; add `+ N unresolved from prior reviews` only when N > 0).
This avoids double-counting: list THIS review's open items from context; for prior reviews
sum `unresolved` over the latest fresh row of each type that records it — plan-review,
plan-design-review, and plan-eng-review; `review` / `codex-review` / `outside-voice` /
`adversarial-review`
carry no `unresolved` field, so they contribute nothing here (dashboard 7-day window, records
scoped to the current plan basename first — same exclusion as the table rows) after you
DROP the current type's row; emit the sentinel only when both are zero.

### Write to the plan file

**PLAN MODE EXCEPTION — ALWAYS RUN:** This writes to the plan file, which is the one
file you are allowed to edit in plan mode. The plan file review report is part of the
plan's living status.

Stage the complete report BODY without the `## PARAX REVIEW REPORT` heading in one unique
file under `${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/`. Use the Write tool, not a shell heredoc,
so report content is never interpreted by the shell. Before publication, read the staged body
back and confirm:
- it has the Runs / Status / Findings table and a VERDICT line;
- its final non-whitespace line is the unresolved-decisions status required above;
- it contains no live `## ` heading.

Then publish through the shared plan-artifact writer:

```bash
: "${PLAN_FILE:?set PLAN_FILE to the exact selected plan path}"
: "${REPORT_TEMP:?set REPORT_TEMP to the staged report-body path}"
bun ${PARAX_ROOT}/bin/parax-plan-artifact.ts report-replace "$PLAN_FILE" "$REPORT_TEMP" || exit $?
bun ${PARAX_ROOT}/bin/parax-plan-artifact.ts check "$PLAN_FILE" || exit $?
rm -f -- "$REPORT_TEMP"
printf 'REVIEW_REPORT_PUBLISHED=%s\n' "$PLAN_FILE"
```

`report-replace` reads and validates the selected plan, builds the complete next content, then
replaces that one file once. It preserves an optional terminal `## PARAX CASE REPORT` and places the review report immediately
before it; without CASE, the report remains terminal. Never delete, append, or reorder these
sections with the Edit or Write tool. If publication fails, leave the selected plan unchanged and
report the error.
