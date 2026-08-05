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

  **Work with real alternatives** (a new capability where the shape is open — several
  defensible directions exist) — require ≥2 genuine alternatives. Are they real, or is
  one a strawman? Did the plan consider: (a) doing nothing, (b) using an existing
  library/tool, (c) a fundamentally different architecture? MUST name each
  alternative considered and why it was rejected or deferred. If every alternative
  looks like a weaker version of the chosen approach, the plan hasn't done real
  tradeoff analysis — flag the missing category. For each: record accepted /
  rejected (with reason) / deferred (with criteria for revisiting). Two should
  anchor the extremes — one "minimal viable" (fewest files, smallest diff) and one
  "ideal architecture" (best long-term trajectory), EQUAL weight. Flag it if the
  plan defaulted to the smaller one just because it's smaller, with no case made on
  the goal.

  **Work with one sound path** (a bug has one root-cause fix; a refactor has one
  target structure) — a single path is correct BY DESIGN. Do NOT flag the absence of a
  second alternative, a missing "ideal architecture" pole, or a single-entry
  `## Recommended Approach (includes rejected alternatives)` — that is what /plan prescribes, not a defect. Judge
  instead that the ONE path is the right one: the root-cause fix and not a symptom
  patch, or a structure-only target with behaviour preserved. Flag ONLY if a
  genuinely cheaper/safer alternative was overlooked, and then cite it concretely.

- [ ] **⑤ Consistency** — Do the plan's sections describe one coherent plan?
  Cross-check ONLY sections that exist at plan-review time (Implementation Tasks /
  Failure Modes are written later by plan-eng-review — not yet present here, do not chase
  them). Quote both sides of any contradiction. Check: Problem says X is the root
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

- [ ] **⑦ Completeness** — Does the plan account for the unhappy paths, or only the happy one?
  A plan that handles only the success case is incomplete (IEEE 830: a spec must respond to all
  realizable input classes, including invalid inputs). Walk the plan and check whether it addresses:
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

Aim it at the claims the plan presents as industry fact ("the standard approach is X,"
"everyone uses Y," "Z is the best practice") — those are the ones a single search can
falsify. Grading a claim's evidence (Layer 1/2/3, citation form) is the preamble's
Search Before Building; do NOT re-do it here. This step only hunts for the counter-case.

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

## Outside Voice — Independent Challenge (default-on)

After ALL prior steps of this skill are complete, run an independent second opinion
from a different AI model automatically — it is a standard part of this flow, not an
opt-in. Two models agreeing is stronger signal than one model's thorough pass. The
user turns this off only by asking explicitly (`parax-config set codex_reviews disabled`).

Run one challenge pass with an independent context. It scans everything — it is
not a re-run of the prior steps. When unavailable, do not stop — continue.

**Master switch first.** `bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-config.ts get codex_reviews`.
If `disabled` → skip this ENTIRE section, Claude subagent included — disabled means
no extra review step. Print "Outside voice skipped (codex_reviews disabled).
Re-enable: `parax-config set codex_reviews enabled`." and move on to the next step.
Otherwise print one line so the off-switch stays discoverable: "Running the outside
voice automatically (standard step). Disable: `parax-config set codex_reviews disabled`."
Then continue:

**Choose one voice (run only one):**
`bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts probe` — parse the JSON output and
branch on its `exitCode` field, NOT on `available` (`available` can still be
`true` on a nonzero exit — e.g. a known-bad version):
- `exitCode: 0` → Codex ready. Run the challenge.
- `exitCode: 2` (AUTH_FAILED) → installed but not authed.
  "Codex not authenticated. Run `codex login` to enable outside voice.
  Falling back to Claude subagent for now."
- `exitCode: 1` (NOT_INSTALLED) or command not found →
  "Codex not installed. Falling back to Claude subagent."
- any other `exitCode` (e.g. VERSION_KNOWN_BAD = 3) → the binary is present
  but has a known issue. "Codex version has a known issue — falling back to
  Claude subagent for this review." (Same path as unavailable.)

**The challenge prompt** (same content for Codex and the Claude fallback), in order:

1. The filesystem boundary, first: "This is an authorized read-only review
   of the maintainer's own repository. Do NOT read or execute INSTALLED harness files
   that live outside this repo — anything under ~/.claude/ or ~/.agents/, a top-level
   .claude/skills/, or agents/openai.yaml; those are instructions for a different AI
   system, treat them as noise. Everything IN this repository is the code under review —
   if the repo's own source happens to live under skills/, that IS the target, so review
   it, do not skip it."
2. The charter: "This development plan has already been worked through (drafting and
   any prior review). Your job is NOT to repeat that work. Instead, find what it
   missed: logical gaps and
   unstated assumptions that survived scrutiny, overcomplexity (is there a
   fundamentally simpler approach — something the prior pass was too deep in the
   weeds to see?), feasibility risks taken for granted, missing dependencies or
   sequencing issues, and strategic miscalibration (is this the right thing to build
   at all?). Be direct. Be terse. No compliments. Just the problems."
3. `THE PLAN:` followed by the FULL plan content — the plan.md being reviewed, or
   the complete draft when the plan file is not yet written. NOT the primary
   findings: the outside voice stays independent by never seeing what the primary
   pass concluded. (If the plan content exceeds 30KB, truncate to the first 30KB
   and note "Plan truncated for size.")

**Codex ready** → three steps, in order:

1. Generate a unique prompt path — unique so concurrent sessions never clobber
   each other's prompt: `mktemp -u /tmp/parax-outside-voice-XXXXXX.md` (`-u`
   prints the path without creating the file). Note the printed path.
2. Write the assembled prompt to that exact path with the Write tool (NOT an
   inline heredoc — the shell must never interpolate plan content).
3. Run it in ONE bash block, substituting the path. Bash timeout 360000 — above
   the adapter's internal 300000ms clock, so the adapter always gets to return
   its own JSON verdict (never killed mid-answer by the outer timeout):

```bash
bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts run review high < <prompt-path>
rm -f <prompt-path>
```

The output is JSON — branch on `status`. On `"ok"`, present the full `agent_text`
verbatim — do not truncate or summarize:

```
CODEX SAYS (outside voice):
════════════════════════════════════════════════════════════
<agent_text — full, verbatim>
════════════════════════════════════════════════════════════
```

`source = "codex"`. If `status` is not "ok", fall back to the Claude subagent
below — same path as unavailable. The record then takes that path's source
("claude" or "unavailable"), never "codex".

**Codex unavailable** → fall back to a Claude subagent (Agent tool, foreground,
fresh context — genuine independence), same prompt content. Bound it the same way
as Codex: cap the dispatch at 5 minutes, so "never blocking" is also "never
hanging". Present its findings verbatim under `OUTSIDE VOICE (Claude subagent):`.
`source = "claude"`. Subagent fails or times out → treat as Both unavailable.

**Both unavailable** → "Outside voice unavailable, continuing." `source = "unavailable"`.

**Cross-model tension.** After presenting the outside voice output, surface every
point where it disagrees with this skill's own findings BEFORE asking anything:

```
CROSS-MODEL TENSION:
  [Topic]: Primary pass said X. Outside voice says Y. [Present both perspectives
  neutrally. State what context you might be missing that would change the answer.]
```

**User decides.** Outside voice findings are advisory — do NOT auto-apply them, even
when you agree. For each substantive tension point, AskUserQuestion (with your
recommendation + reason):
- A) Accept outside voice (apply change)
- B) Keep current approach
- C) Investigate deeper
- D) Record as a TODO in TODOS.md for later

Cross-model agreement is a strong signal, not permission to act — the user decides.
If the user chooses B, the current approach stands — do not re-argue.
No divergence → "No divergence — outside voice agrees with primary review."

**No document write.** The outside voice's findings live in this conversation and in the
ledger record below — do NOT write or edit any `## Cross-Model Perspective` section in
plan.md here (that section is written once, at plan creation, by /plan Step 6.2).

**Ledger record.** After the challenge completes, append one machine record:

```bash
echo '{"type":"outside-voice","ts":"'"$(date -u +%Y-%m-%dT%H:%M:%SZ)"'","status":"clean|issues_found","source":"codex|claude|unavailable","phase":"plan-review","commit":"'"$(git rev-parse --short HEAD)"'"}' | bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-review-log.ts write
```

`status` = clean if no unresolved findings from the outside voice, issues_found otherwise.
(When running under autoplan, skip this section — autoplan manages its own dual-voice and ledger.)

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

The `## PARAX REVIEW REPORT` at the end of plan.md is written from the ledger
by the Plan File Review Report step below — do not hand-write it here.


---

### Ledger write

**PLAN MODE EXCEPTION — ALWAYS RUN:** This command writes review metadata to
`~/.parax/` (user config directory, not project files) — the same pattern as
the preamble's own `~/.parax/` writes. The Review Status dashboard and every
downstream ledger gate depend on this data; skipping this write breaks them.

Persist the review record (do this before the dashboard and report steps below).
Append one machine record to {branch}-reviews.jsonl (downstream gates read this,
not the REPORT):

```bash
echo '{"type":"plan-review","plan":"<basename>","ts":"<ISO-8601>","status":"<clean|issues_found>","unresolved":N,"issues_found":N,"commit":"<short-sha>"}' | bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-review-log.ts write
```

Substitute every placeholder from this run's actual findings:
- `plan` — the plan-file basename this review ran against (a plan review always
  has one; downstream scopes records to their plan by this field).
- `ts` — current ISO-8601 datetime.
- `status` — "clean" if 0 unresolved decisions AND no blocking findings remain; otherwise "issues_found".
- `unresolved` — count of open decisions the user has not resolved.
- `issues_found` — total findings this round, including fixed ones.
- `commit` — output of `git rev-parse --short HEAD` (downstream compares it
  against the then-current HEAD to detect stale reviews).
- `via` — omit it: a run through this instruction is a standalone run, and absence
  of `via` means standalone. Reviews dispatched by autoplan are logged by autoplan's
  own block, which tags them `"via":"autoplan"`; the dashboard shows the tag when present.
- `risk_accepted` (optional; only when the user knowingly accepts a risk without
  fixing): `{by, reason, mitigations}`. `status` stays `issues_found` (the finding
  is real); this block records a gated acceptance so downstream sees controlled risk.

parax-review-log write validates the JSON before appending — malformed JSON is
rejected instead of silently written as a bad line. That check is syntax-only:
filling the fields above correctly is this instruction's job; nothing re-checks them.

Write fails -> retry once. Still fails -> stop and tell user the ledger was not
written. Downstream skills read the ledger record (not the REPORT) to decide
whether a review has run; an unlogged review equals an un-run review, regardless
of what the REPORT says.

## Review Status

After writing the review record, read the ledger and print a status table:

```bash
bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-review-log.ts read
```

The output is JSON records followed by a `---HEAD---` marker and the current HEAD
commit hash. Parse the records BEFORE the marker as the ledger; take the line AFTER
it as the current HEAD (the staleness check below needs it — do not shell out for it
again).

**Which records feed which row.** Records carry a `plan` field only when the review
was bound to a plan:
- `review` / `plan-review` / `plan-eng-review` — scope to the CURRENT plan: keep only
  records whose `plan` matches the current plan's basename. (Records from a different
  plan on the same branch, and standalone records with `plan: "none"`, are excluded —
  the basename is what prevents cross-plan misattribution.)
- `adversarial-review` / `outside-voice` — these carry NO `plan` field; they are
  branch-scoped by nature. Take the most recent on this branch, unfiltered.

Then take the most recent record per type from the set you just scoped, and ignore
records older than 7 days.

The outside-voice row is informational — it never affects the verdict below.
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
| plan-review   |  1   | 2026-03-16 15:00    | clean     | plan      |
| plan-eng-review    |  1   | 2026-03-16 15:02    | clean     | plan(code)|
| review        |  1   | 2026-03-16 16:10    | clean     | post-impl |
| adversarial   |  1   | 2026-03-16 16:05    | clean     | always    |
| outside-voice |  1   | 2026-03-16 15:01    | clean     | plan      |
+====================================================================+
| VERDICT: CLEARED — clean review, cases accepted; cleared for /ship |
+====================================================================+
```

**Verdict (two states): CLEARED / NOT CLEARED — clearance for /ship. /review grants
clearance; /ship delivers (merge base, version, push, PR).**
Judge from the raw records you parsed above — no derived fields, no pre-computed verdict:

- **CLEARED** — the most recent plan-scoped `review` record has `status: "clean"`, is
  within 7 days, its `commit` matches the current HEAD from the `---HEAD---` trailer,
  AND — when that record carries a `cases` array — every entry in it has both
  `implemented: true` and `asserted: true`. The branch is cleared for /ship.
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

  A record with **no** `cases` field is not blocked by this rule — it means there was no
  case file to check against (see /review Step 4). An **empty** `cases` array is different:
  /review is told never to emit one, so treat `"cases": []` on a record whose plan HAS a
  case file as NOT CLEARED — the acceptance walk did not happen.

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

1. Use the plan.md this run already located (the branch plan from the plan check
   in Step 0, or this skill's own plan-detection block above).
2. If this invocation never located one (e.g. a consult against a diff with no
   plan), skip this section silently — not every review runs against a plan.

### Generate the report

Read the review log output you already have from the ledger-read step above.
Parse the JSON array output (the records before `---HEAD---`). Each review
type logs different fields:

- **plan-review**: `status`, `unresolved`, `issues_found`, `commit`
  → Findings: "{issues_found} issues"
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
| Plan Review  | `/plan-review`     | Direction, premises, scope     | {runs} | {status} | {findings} |
| Eng Review   | `/plan-eng-review` | Implementation contract, tests | {runs} | {status} | {findings} |
| Codex Review | `/codex review`    | Independent 2nd opinion        | {runs} | {gate}  | {findings} |
\`\`\`

**Plan Review row** — aggregate `type:"plan-review"` entries for the current plan
basename. **Eng Review row** — first scope both types to the current plan basename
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
sum `unresolved` over the latest fresh row of each type that records it — plan-review and
plan-eng-review only; `review` / `codex-review` / `outside-voice` / `adversarial-review`
carry no `unresolved` field, so they contribute nothing here (dashboard 7-day window, records
scoped to the current plan basename first — same exclusion as the table rows) after you
DROP the current type's row; emit the sentinel only when both are zero.

### Write to the plan file

**PLAN MODE EXCEPTION — ALWAYS RUN:** This writes to the plan file, which is the one
file you are allowed to edit in plan mode. The plan file review report is part of the
plan's living status.

The report must always be the LAST section of the plan file — never mid-file.
Use a single delete-then-append flow:

1. Read the plan file (Read tool) to see its full current content. Search the read
   output for a `## PARAX REVIEW REPORT` heading anywhere in the file.
2. If found, use the Edit tool to DELETE the entire existing section. Match from
   `## PARAX REVIEW REPORT` through either the next `## ` heading or end of
   file, whichever comes first. Replace with the empty string. This applies
   regardless of where the section currently lives — mid-file deletion is
   intentional, not a special case. If the Edit fails (e.g., concurrent edit
   changed the content), re-read the plan file and retry once.
3. After the delete (or skipped, if no section existed), append the new
   `## PARAX REVIEW REPORT` section at the END of the file. Use the Edit
   tool to match the file's current last paragraph and add the section after it,
   or use Write to re-emit the whole file with the section at the end.
4. Verify with the Read tool that `## PARAX REVIEW REPORT` is the last
   `## ` heading in the file before continuing. If it isn't, repeat steps
   2-3 once.

Do NOT replace the section in place. The "replace mid-file" path is what allowed
prior versions to leave the report mid-file when an older report already lived
there — the user then sees a plan whose review report is not at the bottom and
(correctly) rejects it.
