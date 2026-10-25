<!-- AUTO-GENERATED from ship/sections/pre-merge-review.md.tmpl — do not edit directly -->
## Step 9: Pre-Landing Review

Review the diff for structural issues that tests don't catch.

1. Read `${PARAX_ROOT}/skills/review/checklist.md` (the inline pass — the same
   file /review reads at its Step 2.3). If the file cannot be read, **STOP** and report
   the error. Never skip the pre-landing review because the checklist is unreadable.

**Suppressions — these are NOT findings. Do not report them.**

Every finding spends the user's attention, and findings drive the verdict — reporting a
harmless pattern can turn a clean diff into a blocked one. Do not raise:

- **Redundancy that is harmless and aids readability** — a check technically implied by
  another one, kept because it makes the intent obvious at the call site.
- **"Add a comment explaining why this threshold/constant was chosen."** Thresholds move
  during tuning and the comment rots behind them.
- **"This assertion could be tighter"** when the assertion already covers the behaviour
  under test.
- **Consistency-only changes** — rewriting something purely to match how a neighbouring
  construct is written, with no behavioural difference.
- **"Doesn't handle edge case X"** when the input is constrained such that X cannot occur
  on any reachable path.
- **"This test exercises several guards at once."** A test does not have to isolate every
  guard to be a good test.
- **Thresholds tuned from actual evaluation results** — such as an issue cap or a minimum
  score. Do not report a threshold just because it was adjusted.
- **Harmless no-ops** — a filter over a value that can never be present, a guard that can
  never fire, where removing it changes nothing observable.
- **Anything the diff already addresses.** Read the FULL diff before writing a finding: a
  fix later in the same diff means there was never a finding.
- **An accepted shortcut marked `parax-shortcut(<decision id>)`** that names how far it goes
  and when to upgrade. First verify it with `bun ${PARAX_ROOT}/bin/parax-decision.ts read-active`:
  when that id is an active decision, the gap is acknowledged debt, not a completeness gap, and
  the simplification check honors it too. When the id is missing or no longer active, report the
  gap normally and point out that the marker has no matching decision.

Each item above carries its own condition ("harmless", "already covers", "cannot occur").
When an instance fails that condition — the redundancy hides a real bug, the edge case IS
reachable on some path — it is not a suppression: report it, and say what makes this
instance different.

2. Run `git diff origin/<base>` to get the full diff (scoped to feature changes against
   the freshly-fetched base branch).

3. **Check the selected Plan and embedded CASE in pipeline mode.** Reuse the one strict Plan read from
   selection and Step 8's completion evidence for full-plan obligations; CASE adds a per-scenario check
   and never replaces that audit. Standalone mode has no Plan or CASE and skips this item.

   Use `PLAN_SNAPSHOT.caseReport`. A non-null value has already passed complete Plan, CASE-shape,
   and visual-target validation in the single selection call. Walk every `### S<n>` against the diff
   and tests:
   record whether its behavior is implemented and whether a real test asserts its Then outcome.
   Any false result is an ASK finding and follows the same fix-or-explicit-skip gate as other ASK
   findings. No CASE → continue against the full plan evidence from Step 8 and omit `cases` from
   this run.

4. Apply the review checklist in two passes:
   - **Pass 1 (CRITICAL):** SQL & Data Safety, LLM Output Trust Boundary
   - **Pass 2 (INFORMATIONAL):** All remaining categories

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

### Selection (rules, no script)

**Detect stack and scope** (for precise checklist selection):

```bash
# Stack detection
STACK=""
[ -f package.json ] && STACK="${STACK}node "
{ [ -f requirements.txt ] || [ -f pyproject.toml ]; } && STACK="${STACK}python "
[ -f Gemfile ] && STACK="${STACK}ruby "
[ -f go.mod ] && STACK="${STACK}go "
[ -f Cargo.toml ] && STACK="${STACK}rust "
echo "STACK: ${STACK:-unknown}"
# Test framework detection
TEST_FW=""
{ [ -f jest.config.ts ] || [ -f jest.config.js ]; } && TEST_FW="${TEST_FW}jest "
[ -f vitest.config.ts ] && TEST_FW="${TEST_FW}vitest "
{ [ -f spec/spec_helper.rb ] || [ -f .rspec ]; } && TEST_FW="${TEST_FW}rspec "
{ [ -f pytest.ini ] || [ -f conftest.py ]; } && TEST_FW="${TEST_FW}pytest "
[ -f go.mod ] && TEST_FW="${TEST_FW}go-test "
# bun test needs no config file, so key off a bun-shaped test script first, with the
# lockfile as fallback. Without this parax itself detects TEST_FW=unknown and the
# subagent writes a test stub for a framework this repo does not use.
# `.*` not `[^\n]*`: grep is line-oriented already, and inside a bracket expression
# ERE reads `\n` as the letter n — excluding "n" is not what this means to say.
{ grep -qE '"test":.*bun test' package.json 2>/dev/null || [ -f bun.lock ] || [ -f bun.lockb ]; } && TEST_FW="${TEST_FW}bun "
echo "TEST_FW: ${TEST_FW:-unknown}"
# Scope detection — classify what changed
bun ${PARAX_ROOT}/bin/parax-diff-scope.ts <base> 2>/dev/null || true
# Diff scale — computed HERE so selection/run never depend on a later step
DIFF_BASE=$(git merge-base origin/<base> HEAD 2>/dev/null || git merge-base <base> HEAD 2>/dev/null || echo "")
if [ -z "$DIFF_BASE" ]; then
  baseState=unresolvable
  diffLines=0
else
  # git diff against the merge-base includes committed, staged, and unstaged tracked changes.
  # Untracked files need a separate inventory and contribute their full line count.
  _diff=$(git diff "$DIFF_BASE")
  if [ $? -ne 0 ] || ! git ls-files --others --exclude-standard -z >/dev/null; then
    baseState=unresolvable
    diffLines=0
  else
    _has_untracked=no
    _untracked_lines=0
    _untracked_failed=no
    while IFS= read -r -d '' _file; do
      _has_untracked=yes
      _lines=$(awk 'END { print NR + 0 }' < "$_file")
      if [ $? -ne 0 ]; then
        _untracked_failed=yes
        break
      fi
      _untracked_lines=$((_untracked_lines + _lines))
    done < <(git ls-files --others --exclude-standard -z)
    if [ "$_untracked_failed" = yes ]; then
      baseState=unresolvable
      diffLines=0
    else
      _tracked_lines=$(printf '%s\n' "$_diff" | awk '/^diff / { in_hunk = 0 } /^@@ / { in_hunk = 1; next } in_hunk && /^[+-]/ { count++ } END { print count + 0 }')
      diffLines=$((_tracked_lines + _untracked_lines))
      if [ -z "$_diff" ] && [ "$_has_untracked" = no ]; then
        baseState=no-diff
      elif [ "$DIFF_BASE" = "$(git rev-parse HEAD)" ]; then
        baseState=worktree-only
      else
        baseState=resolved
      fi
    fi
  fi
fi
echo "baseState: $baseState | diffLines: $diffLines"
```

### Select checklists

**Always-on (run on every review with 50+ changed lines):**
1. **Testing** — read `${PARAX_ROOT}/skills/checklists/references/testing.md`
2. **Maintainability** — read `${PARAX_ROOT}/skills/checklists/references/maintainability.md`
3. **Engineering** — read `${PARAX_ROOT}/skills/checklists/references/engineering.md`

**If `baseState` is `unresolvable`** (merge-base or effective diff read failed — scope
unknown, `diffLines` is a fake 0): do NOT take the small-diff path. LOAD all eight checklists and the
simplification material, and run
parallel defensively (see
the `unresolvable` branch under Run below). The `diffLines < 50` rule does NOT apply here.

**If `baseState` is `no-diff`** (branch and worktree have no effective diff):
dispatch NOTHING (force flags included) and OMIT the `checklists` object.

**If `baseState` is `worktree-only`**: staged, unstaged, or untracked changes are the
implementation under review. Apply the same size, scope, force, and dispatch rules as a resolved
branch diff.

**Else if `diffLines < 50`** (base resolved — a genuine small diff): Skip all checklists
(unless a checklist is force-flagged on — see Force flags below) — the main critical
pass (Step 9 item 3) covers a small diff inline. Print: "Small diff — running inline; checklists skipped (except any force-flagged on)."
Ledger record for this branch:
- **No checklist runs** (nothing force-flagged) → OMIT the `checklists` object entirely
  (Step 9 item 9 "omit if none ran"): no per-checklist round happened.
- **A checklist is force-flagged on and DOES run** → the object is present, so record the forced
  one normally (`dispatched:true`) and record each checklist skipped for the small diff as
  `{dispatched:false, reason:"small-diff"}`.

**Conditional (dispatch if the matching scope signal is true):**
4. **Correctness** — if SCOPE_BACKEND=true OR SCOPE_API=true. Read `${PARAX_ROOT}/skills/checklists/references/correctness.md`
5. **Security** — if SCOPE_AUTH=true OR SCOPE_FRONTEND=true OR (SCOPE_BACKEND=true AND diffLines > 100). Read `${PARAX_ROOT}/skills/checklists/references/security.md`
6. **Performance** — if SCOPE_BACKEND=true OR SCOPE_FRONTEND=true. Read `${PARAX_ROOT}/skills/checklists/references/performance.md`
7. **Data Migration** — if SCOPE_MIGRATIONS=true. Read `${PARAX_ROOT}/skills/checklists/references/data-migration.md`
8. **API Contract** — if SCOPE_API=true. Read `${PARAX_ROOT}/skills/checklists/references/api-contract.md`

**Simplification (review only, advisory):**
9. **Simplification** — if the scale is known (`baseState` is `resolved` or `worktree-only`)
and `diffLines > 100`. Read `${PARAX_ROOT}/skills/checklists/references/simplification.md`. It looks only for
structure the request did not need; see Simplification advice below. Write-time selection never loads it.

### Adaptive gating

Read per-checklist hit rates across the whole project's review history (all branches,
not just this one — a single branch never accumulates enough dispatches to judge):

```bash
bun ${PARAX_ROOT}/bin/parax-checklist-stats.ts
```

The command prints one line per checklist with its dispatch count, finding count, hit
rate, and a tag. Apply the tags to the **conditional** checklists and simplification that passed
scope selection (the always-on three are never gated — they run every round):

- Tagged `[GATE_CANDIDATE]` (0 findings in 10+ dispatches) → skip it.
  Print: "[name] auto-gated (0 findings in N reviews)."
- Tagged `[NEVER_GATE]` → always dispatch regardless of hit rate. Security and
  data-migration are insurance checklists — they run even when silent.

**Force flags:** `--<name>` (including `--simplification`) or `--all-checklists` force-include a checklist regardless
of scope selection and gating. Apply them as the LAST selection step. A force-flagged
checklist also runs when the small-diff rule skipped the round (it runs sequential there
— see Run). Exception: `no-diff` — an empty effective diff has nothing to check, so nothing
can be forced against it.

Print the selection: "Running N checklists: [names]. Skipped: [names] (scope). Gated: [names] (0 findings in N+ reviews)."

Pass STACK, TEST_FW, and SCOPE_* signals into each subagent's prompt context so it has full awareness of the tech stack and what scope was detected. Also pass `baseState` and `DIFF_BASE` so it receives the exact review state.

### Run LOADed checklists

Each checklist file lives at
`${PARAX_ROOT}/skills/checklists/references/<name>.md`
(/implement reads the same baseline at write time). The diff scale
(`baseState` and `diffLines`, computed in the Selection block above)
determines how to run the same LOAD set:

Before any checklist dispatch, the parent review session MUST read every LOADed checklist at its exact path in full. The matching reviewer must independently read the same exact path in full before reviewing, so pass that exact path in the matching dispatch prompt.
On Claude, the parent MUST call the `Read` tool on each exact checklist path before dispatch. A Bash/shell read, subagent read, file listing, or existence check does not satisfy this step.
On Claude, the subagent MUST call the `Read` tool on that exact path itself, with no offset or limit, before reviewing; a parent summary or excerpt does not satisfy this step.

- **`baseState: unresolvable`** → merge-base or effective diff read failed, so
  `diffLines` is an unreliable `0`. Selection already chose LOAD-all (scope unknown);
  run parallel (treat as large diff), including simplification.
  Warn: "effective review diff unresolvable — running full parallel review defensively."
- **`baseState: no-diff`** → nothing runs because branch and worktree have no
  effective diff.
- **`baseState: worktree-only`** → use the normal `diffLines` threshold below;
  uncommitted implementation changes are not a skip condition.
- **`diffLines < 50`** (base resolved) → checklists were skipped at Selection, so
  normally nothing runs here; any that were force-flagged on run sequential: Read each
  full checklist, check every item against the diff, cite file:line. No subagents.
- **`diffLines >= 50`** (base resolved) → parallel: launch all LOADed
  checklist subagents in one message (multiple Agent tool calls, each with `run_in_background: false`).

  **Subagent configuration:**
  - Use `subagent_type: "general-purpose"`
  - Pass `run_in_background: false` on every checklist Agent call — all checklists must complete
    before merge, and omitting the flag does not guarantee a foreground run
  - Each subagent has fresh context — no prior review bias. Do NOT include the
    Step 9 item 3 inline-pass findings or any other prior conclusions in the prompt;
    the subagent applies its checklist independently.
  - If any checklist subagent fails or times out, log and continue; partial results beat none.
    Record that checklist as `{dispatched:false, reason:"error"}` (NOT `dispatched:true, findings:0`) so a failed run is not counted as a real 0-finding dispatch

  Each subagent's prompt:
	  "Load past learnings for this checklist's domain (<checklist-name>):
	  `bun ${PARAX_ROOT}/bin/parax-learning.ts search --type pitfall --query "<checklist-name>" --limit 5`
	  The command must exit zero before any returned record is used. On a non-zero exit,
	  STOP this checklist and output one CRITICAL `review-integrity` finding naming the
	  learning parser error. Malformed or partial learning rows must not influence checklist selection
	  or the review result. If valid learnings are found, read and incorporate them — past pitfalls
	  inform what to check.


	  Review state: {baseState}. Diff base: {DIFF_BASE}.
	  Apply the review checklist at the exact path below to the diff. Before reviewing,
	  On Claude, the subagent MUST call the `Read` tool on that exact path itself, with no offset or limit, before reviewing; a parent summary or excerpt does not satisfy this step.
	  Run `DIFF_BASE=$(git merge-base origin/<base> HEAD 2>/dev/null || git merge-base <base> HEAD 2>/dev/null || echo ""); if [ -z "$DIFF_BASE" ]; then echo "REVIEW_DIFF_UNRESOLVABLE"; elif ! git diff "$DIFF_BASE"; then echo "REVIEW_DIFF_UNRESOLVABLE"; elif ! git ls-files --others --exclude-standard; then echo "REVIEW_DIFF_UNRESOLVABLE"; fi`.
	  If the review state is `unresolvable` or the command printed
	  `REVIEW_DIFF_UNRESOLVABLE`, output exactly one line —
	  `{"severity":"CRITICAL","confidence":10,"path":"<repo>","category":"review-integrity","summary":"effective review diff unresolvable — this checklist could not read the complete review target","checklist":"<name>"}`
	  — and nothing else. Never report NO FINDINGS off a diff you could not obtain.
	  Otherwise check the diff against every item. The diff includes committed, staged, and
	  unstaged tracked changes. Read every file listed by `git ls-files --others
	  --exclude-standard` in full so untracked implementation is not omitted. If any listed
	  file cannot be read in full, treat that as a review-integrity failure, output the same
	  one-line CRITICAL shape, and do not report NO FINDINGS.
	  Stack context: {STACK}. Test framework: {TEST_FW}.
	  Scope signals: {paste the SCOPE_*=true|false lines printed by the Selection step, verbatim}.

	  When this checklist is `simplification`, report only structure the request did not need: an
	  abstraction with one implementation, an extra wrapper, configuration nobody sets, a hand-written
	  copy of a standard library or platform capability, or code that can be shortened without changing
	  behavior. Name the exact location, what can be removed and what replaces it; name the real
	  standard library function or platform capability. Categories: `delete` (dead code, unused
	  extension points or speculative features that need no replacement), `stdlib`, `native`,
	  `speculative` (a one-implementation abstraction, configuration nobody sets, or a layer with one
	  caller), `shrink` (the same behavior in at least five fewer lines; show the shorter form). Keep
	  tests, error paths, boundary handling, input validation, security measures and accessibility
	  guarantees; necessary smoke tests, self-checks and explicitly required structure are not
	  deletion targets. Harmless duplication that helps reading, pure style unification and anything
	  this diff already resolved follow the existing suppressions. This checklist is advisory only:
	  it reports structure suggestions, never defects; functional, security, compatibility and data
	  defects belong to the other checklists. Output NO FINDINGS when there is no suggestion. Output
	  each suggestion as one JSON line:
	  `{\"severity\":\"INFORMATIONAL\",\"confidence\":N,\"path\":\"file\",\"line\":N,\"category\":\"delete|stdlib|native|speculative|shrink\",\"summary\":\"...\",\"fix\":\"...\",\"lines_removable\":N,\"advisory\":true,\"checklist\":\"simplification\"}`
	  Required fields: severity (always INFORMATIONAL), confidence, path, category, summary,
	  advisory (always true), checklist (always simplification). Optional: line, fix,
	  fingerprint, evidence, lines_removable (the expected net lines removed if adopted, not a
	  change already made).

	  For every other checklist, output each finding as one JSON object per line:
	  `{\"severity\":\"CRITICAL|INFORMATIONAL\",\"confidence\":N,\"path\":\"file\",\"line\":N,\"category\":\"...\",\"summary\":\"...\",\"fix\":\"...\",\"fingerprint\":\"path:line:category\",\"checklist\":\"<name>\",\"test_stub\":\"<skeleton test code>\"}`
	  Required fields: severity, confidence, path, category, summary, checklist.
	  Optional: line, fix, fingerprint, evidence, test_stub.
	  If you can write a test that would catch this issue, include the skeleton
	  in `test_stub` (use the detected test framework TEST_FW — minimal
	  describe/it/test blocks, clear intent). OMIT the `test_stub` field entirely
	  for architectural or design-only findings — do NOT emit it with a null or
	  empty value (reclassification keys on the field being PRESENT).
	  If no findings, output `NO FINDINGS` on a single line and nothing else.
	  Output NOTHING else — no preamble, no summary.
  CHECKLIST PATH: {exact absolute checklist path read by parent}"

  Subagent fails/times out → log and continue; partial results beat none. Record it
  `{dispatched:false, reason:"error"}` (see Record hit rates) — never `dispatched:true, findings:0`.
  A checklist that returned the one-line review-integrity failure also did not complete: keep that
  CRITICAL finding in the report and record the checklist as `{dispatched:false, reason:"error"}`.

### Merge findings

1. Parse each checklist's JSON lines; skip `NO FINDINGS` and non-JSON lines.
2. Compute each finding's fingerprint — the cross-review dedup step reads these back
   next round, so both ends must use the SAME rule:
   - If the `fingerprint` field is present, use it as-is.
   - Otherwise: `path:line:category` when `line` is present, or `path:category`
     when it is not (`line` is an optional field — a finding without one still needs
     a stable fingerprint).
3. Merge findings that share a fingerprint into one, keeping the highest confidence. When the merged
   finding came from 2+ different checklists, tag **MULTI-CHECKLIST CONFIRMED ({checklist names})** and
   add 1 to its confidence (cap 10). Keep each finding's
   `advisory` attribute: merging never turns a real defect into a suggestion, and never counts a
   simplification suggestion as a normal finding.
4. Apply the confidence calibration: 9-10 and 7-8 show normally, 5-6 show with a caveat, 3-4 go to
   the appendix only, and 1-2 are reported only when the severity would be P0.

**Output the merged findings** before they enter Fix-First:

```
CHECKLIST REVIEW: N findings (X critical, Y informational) from Z checklists

[For each normal finding, in order: CRITICAL first, then INFORMATIONAL, sorted by confidence descending;
 simplification suggestions last, each labeled [ADVISORY] in place of the severity]
[SEVERITY] (confidence: N/10, checklist: name) path:line — summary
  Fix: recommended fix
  [If MULTI-CHECKLIST CONFIRMED: show the confirming checklists]

Quality Score: X/10
```

N, X, Y and the quality score count only normal (non-advisory) findings. After the score line:
- simplification completed with suggestions → sum their actual `lines_removable` values and print
  `net: -N lines possible`;
- simplification completed with no suggestions → print `Simplification: lean already — nothing to cut.`;
- simplification not selected, or failed (including a review-integrity failure) → print neither line.
Suggestions and their expected line counts never mean the code was changed.

Merged findings then enter the Fix-First loop alongside findings from other sources.
The Fix-First heuristic applies identically — checklist findings follow the same
AUTO-FIX vs ASK classification — except simplification suggestions, which are always ASK: even a
mechanical one waits for the user's decision; an approved one is changed and verified within the
caller's permissions; an unanswered one stays undecided and is never recorded as fixed or skipped.

### Compute quality score

Compute this at merge time, from THIS checklist round's merged non-advisory findings ONLY.
The critical pass, gap sweep, scope-drift, completion-audit, and adversarial
review are separate sources — they feed Fix-First and the verdict gate, never
this score:
`quality_score = max(0, 10 - (critical_count * 2 + informational_count * 0.5))`
Cap at 10. Each CRITICAL subtracts 2, each INFORMATIONAL subtracts 0.5.
**No checklist round ran** (small diff with nothing force-flagged,
`no-diff`, or nothing selected) → `quality_score = 10.0`.
Record this in the review ledger record's `quality_score` field.

### Gap sweep (conditional)

**Activation:** `diffLines > 200` OR any checklist produced a CRITICAL finding
OR `baseState` is `unresolvable`.

That last one is not an extra trigger — it is the fake-zero guard every `diffLines` rule in
this file needs. When the merge-base or effective diff read failed, `diffLines` is set to a
fake `0` (see the Selection block), so `0 > 200` is false and the sweep would never fire —
precisely when the scope is unknown and Selection has already decided to LOAD everything
defensively. The `diffLines < 50` rule is disabled in that state for the same reason.

If activated, launch ONE more subagent via the Agent tool with `run_in_background: false`.
It receives:
When the gap sweep activates, the parent review session MUST read its exact checklist path in full itself before dispatch. The matching reviewer must independently read the same exact path in full before reviewing, so pass that exact path in the matching dispatch prompt.
On Claude, the parent MUST call the `Read` tool on the exact gap-sweep path before dispatch. A Bash/shell read, subagent read, file listing, or existence check does not satisfy this step.
On Claude, the subagent MUST call the `Read` tool on that exact path itself, with no offset or limit, before reviewing; a parent summary or excerpt does not satisfy this step.
1. The gap-sweep checklist at `${PARAX_ROOT}/skills/checklists/references/gap-sweep.md`
   — read the file, pass its exact absolute path, and require the gap reviewer to read it in full.
2. The merged normal findings and simplification suggestions from the step above, each with its
   `advisory` attribute (so it knows what was already caught).
3. The diff command.

Prompt: "The code has already been reviewed by N checklists
which found the following issues: {merged findings summary}. Your job is to find what they
MISSED. Review state: {baseState}. Diff base: {DIFF_BASE}. Before reviewing,
On Claude, the subagent MUST call the `Read` tool on that exact path itself, with no offset or limit, before reviewing; a parent summary or excerpt does not satisfy this step.
Run `DIFF_BASE=$(git merge-base origin/<base> HEAD 2>/dev/null || git merge-base <base> HEAD 2>/dev/null || echo ""); if [ -z "$DIFF_BASE" ]; then echo "REVIEW_DIFF_UNRESOLVABLE"; elif ! git diff "$DIFF_BASE"; then echo "REVIEW_DIFF_UNRESOLVABLE"; elif ! git ls-files --others --exclude-standard; then echo "REVIEW_DIFF_UNRESOLVABLE"; fi`.
If the review state is `unresolvable` or the command printed
`REVIEW_DIFF_UNRESOLVABLE`, report one CRITICAL finding
(`"category":"review-integrity"`, `"checklist":"gap-sweep"`) and do NOT report NO FINDINGS
off a diff you could not obtain. Otherwise the diff includes committed, staged, and unstaged
tracked changes; Read every file listed by `git ls-files --others --exclude-standard` in full.
If any listed file cannot be read in full, treat that as a review-integrity failure, report the
same one-line CRITICAL shape, and do not report NO FINDINGS. Then look for gaps. Focus on
cross-cutting concerns, integration boundary issues, and failure modes that the per-domain
checklists don't cover.

Output findings as JSON objects, one per line — **the same schema the checklist subagents
use**:
`{\"severity\":\"CRITICAL|INFORMATIONAL\",\"confidence\":N,\"path\":\"file\",\"line\":N,\"category\":\"...\",\"summary\":\"...\",\"fix\":\"...\",\"fingerprint\":\"path:line:category\",\"checklist\":\"gap-sweep\"}`
Required fields: severity, confidence, path, category, summary, checklist.
Optional: line, fix, fingerprint, evidence, test_stub.
If no findings, output `NO FINDINGS` on a single line and nothing else.

CHECKLIST PATH: {exact absolute gap-sweep path read by parent}"

Merge its findings into the findings list before Fix-First, using the same fingerprint
and confidence rules as the checklist round. Gap-sweep findings are tagged
`"checklist":"gap-sweep"`.

If the completed gap sweep returns NO FINDINGS, note: "Gap sweep: no additional issues found."
If the subagent fails or times out, report the failure, record the gap sweep as
`{dispatched:false, reason:"error"}`, and continue; a failed sweep is never a successful NO FINDINGS.

### Record hit rates (for future runs)

After merging, assemble the `checklists` object for this round's ledger record
(written when the review record is appended to {branch}-reviews.jsonl). Include the
gap sweep as an entry when it ran — it is dispatched and produces findings like any
other checklist, and its hit rate belongs in the same history:
- Each LOADed checklist (and the gap sweep when it ran) →
  `{ "dispatched": true, "findings": N, "critical": N, "informational": N }`
- Each SKIPped checklist → `{ "dispatched": false, "reason": "scope" }` (failed scope selection)
  or `{ "dispatched": false, "reason": "gated" }` (auto-gated on 0 findings in 10+ dispatches)
  or `{ "dispatched": false, "reason": "small-diff" }` (small diff skipped the step, but another
  checklist was force-flagged on so the object is present — see Select checklists above)
  or `{ "dispatched": false, "reason": "error" }` (dispatched but the subagent failed or timed
  out, or returned only the review-integrity failure, so it produced no review result). `dispatched:false` entries are skips, not dispatches, so none
  of these affect adaptive hit rates — in particular a failed/timed-out run must NOT be logged as
  `dispatched:true, findings:0`, which would wrongly count as a real 0-finding dispatch and could
  auto-gate the checklist later.
- Gap sweep did NOT trigger → omit it from the object entirely (not applicable, not a skip).
- Simplification counts like any other completed checklist: `findings` is every suggestion it returned
  this round, each counted as informational. Suggestions do not affect the quality score, but they are
  real hits: zero findings are recorded as zero, never skipped.

`advisory` and `lines_removable` belong to this round's results only; the formal ledger keeps its
existing fields. When the record's `findings` hold actual dispositions, follow the existing action,
fingerprint, file, file_sha and confidence rules; an undecided suggestion is not recorded as handled.

`bin/parax-checklist-stats.ts` reads these records across every branch to derive the
hit rates the next review's gating step applies — no separate stats file.

### Cross-review dedup

Before classifying this round's findings, check whether the user has previously
skipped the same finding — re-surfacing changed code is fair; re-surfacing
unchanged code repeatedly is noise.

**Scope: this round's core-check findings and the merged checklist findings (including merged
gap re-check results), before Fix-First classification.** This step runs before the adversarial
review, so findings that pass raises later are NOT filtered here — a finding the user
skipped in an earlier round can still reach Fix-First by that route. Say so when it
happens ("this was skipped in a prior review; the adversarial pass re-raised it")
rather than presenting it as new.

1. Read this branch's machine ledger records only:
   ```bash
   bun ${PARAX_ROOT}/bin/parax-review-log.ts read --branch || exit $?
   ```
   Parse the JSON array output (the records before `---HEAD---`). A validated empty array means
   the optional family is absent. Any non-zero read is malformed, ambiguous, or unreadable data:
   STOP and report it; never treat the failure as "no prior reviews" or use partial rows.

   **If no prior reviews exist, or none of them carry a `findings` array: skip this
   step silently.** Print nothing and continue to Fix-First.

2. Only a record whose `findings` is an array carries finding entries; a numeric `findings`
   (as on `codex-review`, `outside-voice`, or `design-review-lite` records) is a count, so skip
   it. From each `findings` array, collect entries where:
   - `action` strictly equals `skipped`
   - `fingerprint` is non-empty
   - `file` is non-empty

   For each collected skipped finding, ALSO note its PARENT record's `plan` field
   (from the ledger row that contains the `findings` array). The finding's suppression
   scope is the parent record's plan context, not an intrinsic field on the finding
   itself. The parent's `commit` is audit trail only — step 3 does NOT use it to decide
   whether the file changed.

   Ignore `fixed` / `auto-fixed` entries — those findings can recur and must
   be re-checked.

3. Decide whether each skipped finding's file still holds what the user actually saw.
   Compare CONTENT, not commits. Each skipped entry carries `file_sha` — the hash of
   that file at the moment it was skipped (step 7 writes it). Recompute it now:
   ```bash
   git hash-object -- "<that skip's file>"
   ```
   Same hash → the file is byte-for-byte what was reviewed. Different, or the file is
   gone → it changed.

   Every skipped entry has a strictly parsed `file_sha`. If the file is unreadable now,
   what the user saw cannot be compared. Fail OPEN: raise the finding rather than suppress it.
   Silently suppressing on an unverifiable skip is how a real defect disappears.

4. Compute each of this round's findings' fingerprint with the SAME rule the checklist
   merge step uses — the two ends must agree or suppression silently fails:
   - If the finding carries a `fingerprint` field, **use it as-is**.
   - Otherwise: `path:line:category` when a line number is present, or
     `path:category` when it is not.
   `path` is the repo-relative path; `category` is whatever the finding already
   carries (free text — no fixed vocabulary).

5. Suppress a finding only when ALL of these hold:
   - Its fingerprint matches a prior `skipped` fingerprint exactly
   - AND it is in the **same file**: this finding's path equals that skip's `file`.
     Do not lean on the fingerprint to carry identity — step 4 uses a supplied
     `fingerprint` field as-is, so two findings in different files can share one
     (`null-check`, say). Without this check, a skip on `a.ts` silently suppresses a
     real finding in `b.ts` that the user never saw.
   - AND the file's current `git hash-object` equals that skip's stored `file_sha`
     (step 3). A file that no longer reads means unknowable — raise, do not suppress.
   - AND the prior skip record's `plan` context matches this round's plan context:
     a skip from a standalone review (`plan: "none"`) does NOT suppress a finding
     in a plan-bound review, and vice versa. Two standalone reviews on the same
     branch DO cross-suppress (same `"none"` context).

   Print: `Suppressed N findings from prior reviews (previously skipped by user, code unchanged).`
   Print it only when at least one finding was suppressed.

6. Output a graded summary header for the ordinary findings that actually remain:
   `Review: N issues (X critical, Y informational)`. Simplification suggestions stay in their own
   list and are not counted in this header.

7. When writing this round's {branch}-reviews.jsonl record, include `action` and
   `confidence` for each finding. Use the same fingerprint you computed in step 4.
   For a skip, capture what the user actually saw:
   ```bash
   git hash-object -- "<that finding's file>"
   ```
   and store it as `file_sha`. Take it at skip time, from the working tree — that is the
   content the decision was made against; a commit hash would record something else.
   - User skips → `{ "fingerprint":"<computed above>", "action":"skipped", "file":"path", "file_sha":"<git hash-object output>", "confidence":N }`
   - Manually fixed after review → `action:"fixed", confidence:N`
   - Auto-fixed during review → `action:"auto-fixed", confidence:N`

   Suppressed findings (step 5) are NOT written — they were already recorded in the
   prior review's entry.

Only `skipped` drives future suppression. When uncertain whether two findings
are the same, raise rather than suppress.

5. **Classify each finding from both the inline pass and the parallel-checklist
   subagents as AUTO-FIX or ASK**, per the Fix-First Heuristic in the file read in Step 1.
   Critical findings lean toward ASK; informational lean toward AUTO-FIX.

6. **Auto-fix all AUTO-FIX items.** Apply each fix. Output one line per fix:
   `[AUTO-FIXED] [file:line] Problem → what you did`

7. **If ASK items remain,** present them in ONE AskUserQuestion:
   - List each with number, severity, problem, recommended fix
   - Per-item options: A) Fix  B) Skip
   - Overall RECOMMENDATION
   - If 3 or fewer ASK items, you may use individual AskUserQuestion calls instead

8. **After all fixes (auto + user-approved):**
   - If ANY fixes were applied: commit fixed files by name
     (`git add <fixed-files> && git commit -m "fix: pre-landing review fixes"`), then
     **STOP** and tell the user to run `/ship` again to re-test.
   - If no fixes applied (all ASK items skipped, or no issues found): continue to
     Step 11.

9. Output summary: `Pre-Landing Review: N issues — M auto-fixed, K asked (J fixed, L skipped)`

   If no issues found: `Pre-Landing Review: No issues found.`

10. Persist the review result to the ledger. `plan` is the located plan's basename
   (pipeline mode) or `"none"` (standalone); `via:"ship"` distinguishes this from a
   standalone `/review` run:
```bash
echo '{"type":"review","plan":"<basename|none>","status":"clean|issues_found","issues_found":N,"critical":N,"informational":N,"quality_score":SCORE,"checklists":CHECKLISTS_JSON,"findings":FINDINGS_JSON,"cases":CASES_JSON,"via":"ship"}' | bun ${PARAX_ROOT}/bin/parax-review-log.ts write
```
Substitute real values from the summary counts above.
- `quality_score` = the quality score from the parallel-checklist round (e.g., 7.5).
  If checklist subagents were skipped (small diff), use `10.0`
- `checklists` = the per-checklist stats object from the parallel round. Each checklist
  that was considered gets an entry: `{"dispatched":true/false,"findings":N}` if
  dispatched, or `{"dispatched":false,"reason":"scope|gated"}` if skipped
- `cases` = this run's additional embedded-CASE check, using the same object shape as `/review`
  (`{"id":"S1","implemented":true,"asserted":true}`), one entry per `### S<n>` block with no
  omissions. Omit the whole field when CASE is absent or ship is standalone. Do not copy a prior
  `/review` row blindly: the pre-landing review must re-check current code and tests because this
  newer row supersedes the earlier review record. `cases` does not summarize full-plan completion;
  Step 8 and the findings/verdict carry obligations outside CASE.
- `findings` = array of per-finding records. For a `skipped` entry, `file`, `file_sha`
  and `confidence` are NOT optional: next round's cross-review dedup needs all three to
  verify the skip, and an entry missing any of them is unverifiable — the finding the
  user already dismissed gets raised again. `file_sha` is `git hash-object -- <file>`
  taken at skip time (see the Cross-review dedup step):
  `{"fingerprint":"path:line:category","file":"path","file_sha":"<git hash-object output>","severity":"CRITICAL|INFORMATIONAL","action":"auto-fixed|fixed|skipped","confidence":N}`

Save the review output — it goes into the PR body in Step 19.

---
