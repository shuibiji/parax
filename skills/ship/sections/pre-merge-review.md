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
  and when to upgrade. Use the current project's active-decision snapshot if you already have a current result;
  otherwise run `bun "${PARAX_ROOT}/bin/parax-decision.ts" read-active`. Report stderr diagnostics even on success,
  and use the returned JSON array. If the read fails or stdout is not a valid JSON array, report the error and leave
  the marker unverified; assess the gap on independent evidence and continue the review.
  Honor the marker only if the exact ID matches an active user decision whose rationale covers this gap,
  including its stated limit and upgrade trigger. The simplification check follows the same rule.
  If the change or requirement shows that the agreed upgrade trigger has occurred, review the gap normally.
  If the ID is missing or inactive, flag the unmatched marker and review the gap normally.
  If the decision covers a different choice, explain the mismatch and review the gap normally.

Each item above carries its own condition ("harmless", "already covers", "cannot occur").
When an instance fails that condition — the redundancy hides a real bug, the edge case IS
reachable on some path — it is not a suppression: report it, and say what makes this
instance different.

2. Reuse the scoped changes against the fetched base from intake: committed changes, staged and unstaged diffs, and contents of authorized untracked files. Refresh changed or missing material before both core passes. If required material is unreadable, report the error and stop the affected review.

3. In pipeline mode use the full strict Plan, Step 8 completion and the independent CASE read during intake. For every scenario and every Then inspect the implementation and a real assertion. Record `id`, `implemented` and `asserted` for each scenario; any uncovered behavior or Then keeps its flag false and enters ASK. When CASE is absent, keep full Plan review and omit `cases`; standalone skips this Plan-specific check. Return faulty requirements, CASE or approved designs to their actual producer. Reuse decisions; after an accepted upstream revision read its actual published path and refresh affected CASE, design, test plans and QA. Cancellation leaves the item open.

4. Apply the review checklist in two passes:
   - **Pass 1 (CRITICAL):** SQL & Data Safety, LLM Output Trust Boundary
   - **Pass 2 (INFORMATIONAL):** All remaining categories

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

> **STOP.** Before running the frontend-only Design Review Lite pass (Step 10), Read `${PARAX_ROOT}/skills/ship/sections/design-review-lite.md` and execute it
> in full. Do not work from memory — that section is the source of truth for this step.

### Selection (rules, no script)

**Detect stack and scope.** Use the same merge base for scope detection, line counts and the checklist diff. If the caller has already reported DIFF_BASE for this target, pass that exact value into this shell, even if it is empty, and keep its diagnostic. Otherwise, leave DIFF_BASE unset and pass the detected baseline branch as BASE_BRANCH:

```bash
if ! REPO_ROOT=$(git rev-parse --show-toplevel) || ! cd -- "$REPO_ROOT"; then
  printf 'REPO_ROOT: \nDIFF_BASE: \nbaseState: unresolvable | diffLines: 0\n'
  exit 0
fi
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
if [ -f package.json ] && bun -e '
  const script = (await Bun.file("package.json").json()).scripts?.test;
  const words = typeof script === "string"
    ? script.replace(/\\ |"[^"]*"|\x27[^\x27]*\x27|(?<=^|[\s;&|()<>])#.*/g, "_")
    : "";
  const bunTest = /(?:^|[;&|])\s*(?:\(\s*)?(?:[A-Za-z_]\w*=[^\s;&|]*\s+)*bun[ \t]+test(?:[\s;&|<>)]|$)/m;
  process.exit(bunTest.test(words) ? 0 : 1);
'; then
  TEST_FW="${TEST_FW}bun "
fi
echo "TEST_FW: ${TEST_FW:-unknown}"
# Scope detection and line counts use the same base
if [ -z "${DIFF_BASE+x}" ]; then
  DIFF_BASE=$(git merge-base "origin/$BASE_BRANCH" HEAD 2>/dev/null || git merge-base "$BASE_BRANCH" HEAD)
fi
if [ -z "$DIFF_BASE" ]; then
  baseState=unresolvable
  diffLines=0
else
  if _scope=$(bun "${PARAX_ROOT}/bin/parax-diff-scope.ts" "$DIFF_BASE"); then
    printf '%s\n' "$_scope"
  else
    echo "Scope signals unavailable for this round." >&2
  fi
  # git diff against the merge-base includes committed, staged, and unstaged tracked changes.
  # Untracked files need a separate inventory and contribute their full line count.
  _diff=$(git diff --no-color --no-ext-diff --numstat "$DIFF_BASE" --)
  if [ $? -ne 0 ]; then
    baseState=unresolvable
    diffLines=0
  else
    _has_untracked=no
    _untracked_lines=0
    _count_failed=no
    while IFS= read -r -d '' _file; do
      _has_untracked=yes
      if [ -L "$_file" ]; then
        _lines=$(set -o pipefail; readlink -n "./$_file" | awk 'END { print NR + 0 }')
      else
        _lines=$(awk 'END { print NR + 0 }' < "$_file")
      fi
      if [ $? -ne 0 ]; then
        _count_failed=yes
        break
      fi
      _untracked_lines=$((_untracked_lines + _lines))
    done < <(git ls-files --others --exclude-standard -z)
    if ! wait "$!"; then
      _count_failed=yes
    fi
    _tracked_lines=0
    if [ "$_count_failed" = no ] && [ -n "$_diff" ]; then
      _tracked_lines=$(awk -F '\t' '{ count += $1 + $2 } END { print count + 0 }' <<< "$_diff") || _count_failed=yes
    fi
    if [ "$_count_failed" = yes ]; then
      baseState=unresolvable
      diffLines=0
    else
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
printf 'REPO_ROOT: %s\nDIFF_BASE: %s\n' "$REPO_ROOT" "$DIFF_BASE"
echo "baseState: $baseState | diffLines: $diffLines"
```

### Select checklists

**Always-on (run on every review with 50+ changed lines):**
1. **Testing** — read `${PARAX_ROOT}/skills/checklists/references/testing.md`
2. **Maintainability** — read `${PARAX_ROOT}/skills/checklists/references/maintainability.md`
3. **Engineering** — read `${PARAX_ROOT}/skills/checklists/references/engineering.md`

**If `baseState` is `unresolvable`**, selection could not resolve the base or count the changed lines. Keep the actual diagnostic. The reported zero is not a measured size: LOAD all eight checklists and the simplification material, then run them in parallel. A failed size estimate does not establish that the review target is unreadable.

**If `baseState` is `no-diff`** (branch and worktree have no effective diff):
dispatch NOTHING (force flags included) and OMIT the `checklists` object.

**If `baseState` is `worktree-only`**: staged, unstaged, or untracked changes are the
implementation under review. Apply the same size, scope, force, and dispatch rules as a resolved
branch diff.

**Else if `diffLines < 50`** (base resolved — a genuine small diff): Skip all checklists
(unless a checklist is force-flagged on — see Force flags below) — the main critical
pass (Step 9 item 4) covers a small diff inline. Print: "Small diff — running inline; checklists skipped (except any force-flagged on)."
Ledger record for this branch:
- **No checklist runs** (nothing force-flagged) → OMIT the `checklists` object entirely
  (Step 9 item 10 "omit if none ran"): no per-checklist round happened.
- If any checklists are forced on, include `checklists`. Record each forced check that completed successfully as `dispatched:true`, each failed check as `{dispatched:false, reason:"error"}`, and checks skipped for the small diff as `{dispatched:false, reason:"small-diff"}`. Use the actual counts for completed checks as described under **Record hit rates**.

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

Skip this lookup if there is no in-scope checklist that history could remove. Small diffs, forced selections, the three always-on checklists and the two gate exemptions do not need it. For a resolved or worktree-only diff with an eligible candidate, read the project's per-checklist hit rates across all branches:

```bash
bun "${PARAX_ROOT}/bin/parax-checklist-stats.ts"
```

If the stats command fails, report its diagnostic and skip historical gating for this run. Keep scope, size, and force decisions. A successful empty history needs no notice.

The command prints one line per checklist with its dispatch count, finding count, hit
rate, and a tag. Apply tags only to in-scope conditional checklists, including simplification,
that the user did not force on:

- Tagged `[GATE_CANDIDATE]` (0 findings in 10+ dispatches) → skip it.
  Print: "[name] auto-gated (0 findings in N reviews)."
- Tagged `[NEVER_GATE]` → always dispatch regardless of hit rate. Security and
  data-migration are insurance checklists — they run even when silent.

**Force flags:** `--<name>` (including `--simplification`) or `--all-checklists` force-include a checklist regardless
of scope selection and gating. Apply them as the LAST selection step. A force-flagged
checklist also runs when the small-diff rule skipped the round (it runs sequential there
— see Run). Exception: `no-diff` — an empty effective diff has nothing to check, so nothing
can be forced against it.

Print the selection: "Running N checklists: [names]. Skipped: [names] (scope). Gated: [names] (0 findings in N+ reviews)." For a small diff, use "Skipped: [names] (small-diff)" and omit the gated list.

If the scope command failed, do not use partial signals or treat them as false. Keep the always-on, size-based, and forced selections under the rules above; scope-based selection uses only known signals.

Pass STACK, TEST_FW, and SCOPE_* signals into each subagent's prompt context so it has full awareness of the tech stack and what scope was detected. Also pass `REPO_ROOT`, `baseState`, and `DIFF_BASE` so it receives the exact review state.

### Run LOADed checklists

Each checklist file lives at
`${PARAX_ROOT}/skills/checklists/references/<name>.md`
(/parax:implement reads the same baseline at write time). The diff scale
(`baseState` and `diffLines`, computed in the Selection block above)
determines how to run the same LOAD set:

For parallel dispatch, the parent reads each selected checklist in full and includes its full text in the matching reviewer's prompt.
If the parent cannot read a selected checklist, report the read error and record that checklist as `{dispatched:false, reason:"error"}`. Skip it and continue with the remaining checklists. The caller's rule for its required core checklist and review target still applies.

For each checklist selected for parallel dispatch, the parent first runs:
`bun "${PARAX_ROOT}/bin/parax-learning.ts" search --type pitfall --query "<checklist-name>" --limit 5`.
Pass only valid records from a successful lookup to that checklist. If none are found, continue silently.
On a failed lookup, report the actual error, discard the partial output, and dispatch the checklist without learnings.

- **`baseState: unresolvable`** → run all eight checklists and simplification in parallel. Pass along the diagnostic from the base lookup or line count, if available. Only the target read determines whether the full diff is available.
- **`baseState: no-diff`** → nothing runs because branch and worktree have no
  effective diff.
- **`baseState: worktree-only`** → use the normal `diffLines` threshold below;
  uncommitted implementation changes are not a skip condition.
- **`diffLines < 50`** (base resolved) → checklists were skipped at Selection, so
  normally nothing runs here; any that were force-flagged on run sequentially in the main review.
  Use the tracked patch from DIFF_BASE in REPO_ROOT and the full contents of untracked files (link text for symlinks).
  Reuse what the main review has already read for this target. For anything missing, follow the corresponding target-read instructions in the reviewer prompt below.
  If the target is unreadable, report the same CRITICAL `review-integrity` finding and mark each affected check as `error`. Keep the original diagnostic.
  Read each selected checklist in full and apply it to that target. Give the path for each finding and include the line number when available. Use the matching result format below: one JSON object per finding or suggestion, or just `NO FINDINGS` if the check succeeds with none. Use the material-read error rule above and send completed results through the same merge and ledger. No subagents.

**Parallel dispatch.** If `baseState` is `unresolvable` or `diffLines >= 50`, launch all selected checklist reviewers in one message (multiple Agent tool calls, each with `run_in_background: false`).

  **Subagent configuration:**
  - Use `subagent_type: "general-purpose"`
  - Pass `run_in_background: false` on every checklist Agent call — all checklists must complete
    before merge, and omitting the flag does not guarantee a foreground run
  - Each subagent has fresh context — no prior review bias. Do NOT include the
    Step 9 item 4 inline-pass findings or any other prior conclusions in the prompt;
    the subagent applies its checklist independently.
  - If any checklist subagent fails or times out, log and continue; partial results beat none.
    Record that checklist as `{dispatched:false, reason:"error"}` (NOT `dispatched:true, findings:0`) so a failed run is not counted as a real 0-finding dispatch

  Each subagent's prompt: send the shared text below, then append one result format. Use the simplification format for that checklist and the ordinary findings format for all others.
	  "Domain learnings: {valid records supplied by the parent, if any}.
	  Review state: {baseState}. Repository root: {REPO_ROOT}. Diff base: {DIFF_BASE}. Selection diagnostic: {actual diagnostic, if any}.
	  Apply the full checklist below to the diff.
	  Pass the selected REPO_ROOT and DIFF_BASE to this shell as variables, then run:

```bash
set -o pipefail
if [ -z "$REPO_ROOT" ] || [ -z "$DIFF_BASE" ]; then
  echo "REVIEW_DIFF_UNRESOLVABLE"
else
  cd -- "$REPO_ROOT" &&
    git diff --no-color --no-ext-diff "$DIFF_BASE" -- &&
    git ls-files --others --exclude-standard -z | bun -e 'console.log(JSON.stringify((await Bun.stdin.text()).split("\0").slice(0, -1)))' || {
      rc=$?
      echo "REVIEW_DIFF_UNRESOLVABLE"
      exit "$rc"
    }
fi
```
On success, Read every file listed by the final JSON path list in full, relative to REPO_ROOT. For an untracked symlink, read its link text, not the target.
If the command prints `REVIEW_DIFF_UNRESOLVABLE` or a listed file cannot be read in full, return exactly one CRITICAL JSON finding and stop this check. Use confidence 10, category `review-integrity`, and this checklist's name. Put the failing file or repository in `path`, what failed in `summary`, and the actual diagnostic and any known exit status in `evidence`. If the base is empty, report that fact and include any diagnostic supplied with the review state. Do not report NO FINDINGS for an unreadable target.
	  With a readable target, apply every checklist item to the full diff, including the untracked contents.
	  Stack context: {STACK}. Test framework: {TEST_FW}.
	  Scope signals: {paste the SCOPE_*=true|false lines printed by the Selection step, verbatim}.

	  Output nothing except the requested result.
  CHECKLIST:
  {full checklist text}"

  **Simplification result format:**
  Report only structure the request did not need: an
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
	  `{"severity":"INFORMATIONAL","confidence":9,"path":"src/format.ts","line":12,"category":"stdlib","summary":"The padding loop duplicates String.padStart.","fix":"Use String.padStart.","lines_removable":6,"advisory":true,"checklist":"simplification"}`
	  Required fields: severity (always INFORMATIONAL), confidence, path, category, summary,
	  advisory (always true), checklist (always simplification). Optional: line, fix,
	  evidence, lines_removable (the expected net lines removed if adopted, not a
	  change already made).

	  **Ordinary findings format:**
  Use severity CRITICAL or INFORMATIONAL and output each finding as one JSON object per line. Example:
	  `{"severity":"INFORMATIONAL","confidence":8,"path":"src/report.ts","line":24,"category":"correctness","summary":"An empty report counts as one row.","fix":"Return zero for an empty report.","checklist":"correctness","test_stub":"expect(rowCount([])).toBe(0)"}`
	  Required fields: severity, confidence, path, category, summary, checklist.
	  Optional: line, fix, evidence, test_stub.
	  If you can write a test that would catch this issue, include the skeleton
	  in `test_stub` (use the detected test framework TEST_FW — minimal
	  describe/it/test blocks, clear intent). OMIT the `test_stub` field entirely
	  for architectural or design-only findings — do NOT emit it with a null or
	  empty value (reclassification keys on the field being PRESENT).
	  If no findings, output `NO FINDINGS` on a single line and nothing else.
	  Output NOTHING else — no preamble, no summary.

  Subagent fails/times out → log and continue; partial results beat none. Record it
  `{dispatched:false, reason:"error"}` (see Record hit rates) — never `dispatched:true, findings:0`.
  A checklist that returned the one-line review-integrity failure also did not complete: keep that
  CRITICAL finding in the report and record the checklist as `{dispatched:false, reason:"error"}`.

### Merge findings

1. Record zero findings only when the checklist succeeded and its entire response is `NO FINDINGS`. Otherwise, keep the valid JSON findings and skip non-JSON lines. If there are no valid findings, report any diagnostic and record the checklist as an error. A failed check stays marked as an error even if some findings are usable. Apply the same rule to the gap sweep.
   As the parent reviewer, apply this review's Suppressions before accepting findings from sequential or parallel checks. Use the accepted-shortcut rule and the current decision evidence for simplification suggestions. Leave suppressed suggestions out of the report, line savings, gap-sweep input and Fix-First. Hit rates still reflect what each completed checklist actually returned.
2. Merge reports of the same issue at the same location in this review into one,
   keeping the highest confidence. When the merged
   finding came from 2+ different checklists, tag **MULTI-CHECKLIST CONFIRMED ({checklist names})** and
   add 1 to its confidence (cap 10). Keep each finding's
   `advisory` attribute: merging never turns a real defect into a suggestion, and never counts a
   simplification suggestion as a normal finding.
3. Apply the confidence calibration: 9-10 and 7-8 show normally, 5-6 show with a caveat, 3-4 go to
   the appendix only, and 1-2 are reported only when the severity would be P0.

**Output the merged findings** before they enter Fix-First:

```
CHECKLIST REVIEW: N findings (X critical, Y informational) from Z checklists

[For each normal finding, in order: CRITICAL first, then INFORMATIONAL, sorted by confidence descending;
 simplification suggestions last, each labeled [ADVISORY] in place of the severity]
[SEVERITY] (confidence: N/10, checklist: name) path[:line] — summary
  Fix: recommended fix
  [If MULTI-CHECKLIST CONFIRMED: show the confirming checklists]

Quality Score: X/10
```

Exclude advisory suggestions and `review-integrity` failures from N, X, Y and the quality score. Report integrity failures separately as CRITICAL. After the score line:
- If simplification succeeded and returned suggestions, sum only the `lines_removable` values from suggestions shown in the report after suppressions and confidence filtering. If none of the displayed suggestions has an estimate, print neither line. Otherwise, print `net: -N lines possible`.
- simplification succeeded with only `NO FINDINGS` → print `Simplification: lean already — nothing to cut.`;
- simplification not selected, or failed (including a review-integrity failure) → print neither line.
Suggestions and their expected line counts never mean the code was changed.

Review cannot approve and Ship stops when the required target is unreadable.
Do not offer a fix or skip for that integrity failure.
For ordinary code findings, checklist results follow the same
AUTO-FIX vs ASK classification — except simplification suggestions, which are always ASK: even a
mechanical one waits for the user's decision; an approved one is changed and verified within the
caller's permissions; an unanswered one stays undecided and is never recorded as fixed or skipped.

### Compute quality score

Compute this at merge time, from THIS checklist round's merged non-advisory findings ONLY. Count code defects; a `review-integrity` failure affects the verdict, not this score.
The critical pass, gap sweep, completion-audit, and adversarial review
are separate sources — they feed Fix-First and the verdict gate, never
this score:
`quality_score = max(0, 10 - (critical_count * 2 + informational_count * 0.5))`
Cap at 10. Each CRITICAL subtracts 2, each INFORMATIONAL subtracts 0.5.
**No checklist round ran** (small diff with nothing force-flagged,
`no-diff`, or nothing selected) → `quality_score = 10.0`.
Record this in the review ledger record's `quality_score` field.

### Gap sweep (conditional)

**Activation:** `diffLines > 200` OR any checklist produced a CRITICAL finding
OR `baseState` is `unresolvable`.

An unknown line count is not a measured zero. Keep the sweep enabled in that state, just as selection keeps the domain checks enabled.

If activated, launch ONE more subagent via the Agent tool with `run_in_background: false`.
It receives:
1. The absolute path to the gap-sweep checklist at `${PARAX_ROOT}/skills/checklists/references/gap-sweep.md`.
2. The merged normal findings and simplification suggestions from the step above, each with its
   `advisory` attribute (so it knows what was already caught).
3. The diff command.

Prompt: "The first N checklists reported:
{merged normal findings and simplification suggestions, with any advisory attributes preserved}
Look for issues they missed. Review state: {baseState}. Repository root: {REPO_ROOT}. Diff base: {DIFF_BASE}. Selection diagnostic: {actual diagnostic, if any}. Read the checklist at CHECKLIST PATH in full.
If the checklist read fails, return the read error instead of findings.
Pass the selected REPO_ROOT and DIFF_BASE to this shell as variables, then run:

```bash
set -o pipefail
if [ -z "$REPO_ROOT" ] || [ -z "$DIFF_BASE" ]; then
  echo "REVIEW_DIFF_UNRESOLVABLE"
else
  cd -- "$REPO_ROOT" &&
    git diff --no-color --no-ext-diff "$DIFF_BASE" -- &&
    git ls-files --others --exclude-standard -z | bun -e 'console.log(JSON.stringify((await Bun.stdin.text()).split("\0").slice(0, -1)))' || {
      rc=$?
      echo "REVIEW_DIFF_UNRESOLVABLE"
      exit "$rc"
    }
fi
```
On success, Read every file listed by the final JSON path list in full, relative to REPO_ROOT. For an untracked symlink, read its link text, not the target.
If the command prints `REVIEW_DIFF_UNRESOLVABLE` or a listed file cannot be read in full, return exactly one CRITICAL JSON finding and stop this check. Use confidence 10, category `review-integrity`, and this checklist's name. Put the failing file or repository in `path`, what failed in `summary`, and the actual diagnostic and any known exit status in `evidence`. If the base is empty, report that fact and include any diagnostic supplied with the review state. Do not report NO FINDINGS for an unreadable target.
Use `gap-sweep` as the checklist name. With a readable target, review the complete tracked and untracked changes for gaps. Focus on
cross-cutting concerns, integration boundary issues, and failure modes that the per-domain
checklists don't cover.

Output findings as JSON objects, one per line — **the same schema the checklist subagents
use**:
`{"severity":"CRITICAL","confidence":9,"path":"src/import.ts","line":18,"category":"correctness","summary":"The importer commits a partial batch after a write failure.","fix":"Roll back the batch on failure.","checklist":"gap-sweep"}`
Required fields: severity, confidence, path, category, summary, checklist.
Optional: line, fix, evidence, test_stub.
If no findings, output `NO FINDINGS` on a single line and nothing else.

CHECKLIST PATH: {absolute gap-sweep checklist path}"

Merge its findings before Fix-First. Apply this review's Suppressions and the same issue,
location and confidence rules as in the domain round. Gap-sweep findings are tagged
`"checklist":"gap-sweep"`.

If the gap sweep succeeded with only `NO FINDINGS`, note: "Gap sweep: no additional issues found."
If the reviewer reports a checklist read error, fails, or times out, report the failure, record the gap sweep as
`{dispatched:false, reason:"error"}`, and continue; a failed sweep is never a successful NO FINDINGS.

### Record hit rates (for future runs)

After merging, assemble the `checklists` object for this round's ledger record
(written when the review record is appended to {branch}-reviews.jsonl). Include the gap sweep when it activates, even if its checklist could not be read.
- Each completed checklist (including a completed gap sweep) →
  `{ "dispatched": true, "findings": N, "critical": N, "informational": N }`
- Each SKIPped checklist → `{ "dispatched": false, "reason": "scope" }` (failed scope selection)
  or `{ "dispatched": false, "reason": "gated" }` (auto-gated on 0 findings in 10+ dispatches)
  or `{ "dispatched": false, "reason": "small-diff" }` (small diff skipped the step, but another
  checklist was force-flagged on so the object is present — see Select checklists above)
  or `{ "dispatched": false, "reason": "error" }` (the checklist material could not be read,
  or the subagent failed, timed out, or returned only the review-integrity failure, so it produced no review result). `dispatched:false` entries are skips, not dispatches, so none
  of these affect adaptive hit rates — in particular a failed/timed-out run must NOT be logged as
  `dispatched:true, findings:0`, which would wrongly count as a real 0-finding dispatch and could
  auto-gate the checklist later.
- Gap sweep did NOT trigger → omit it from the object entirely (not applicable, not a skip).
- Simplification counts like any other completed checklist: `findings` is every suggestion it returned
  this round, each counted as informational. Suggestions do not affect the quality score, but they are
  real hits: zero findings are recorded as zero, never skipped.

`advisory` and `lines_removable` belong to this round's results only; the formal ledger keeps its
existing fields. When the record's `findings` hold actual dispositions, record action, file and
confidence; an undecided suggestion is not recorded as handled.

`bin/parax-checklist-stats.ts` reads these records across every branch to derive the
hit rates the next review's gating step applies — no separate stats file.

Summarize the current ordinary findings as `Review: N issues (X critical, Y informational)`.
List simplification suggestions separately; they are not included in these counts.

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

8. After authorized fixes, verify them with the Step 5 runner, commit only the named files and repeat pre-landing review in this invocation. Refresh affected Plan acceptance, checklist and bounded QA. Preserve still-applicable decisions. If the third round still changes files, stop and report lack of convergence. Continue only on a round with no new fixes after all ASK choices; silence is not acceptance.

9. Output summary: `Pre-Landing Review: N issues — M auto-fixed, K asked (J fixed, L skipped)`

   If no issues found: `Pre-Landing Review: No issues found.`

10. Persist the review result to the ledger. `plan` is the located plan's basename
   (pipeline mode) or `"none"` (standalone); `via:"ship"` distinguishes this from a
   standalone `/review` run:
```bash
echo '{"type":"review","plan":"<basename|none>","status":"clean|issues_found","issues_found":N,"critical":N,"informational":N,"quality_score":SCORE,"checklists":CHECKLISTS_JSON,"findings":FINDINGS_JSON,"cases":CASES_JSON,"qa_run_id":"<run-id|not_attached>","qa_result":"PASS|FAIL|UNVERIFIED|NOT_APPLICABLE","qa_current":QA_CURRENT,"via":"ship"}' | bun "${PARAX_ROOT}/bin/parax-review-log.ts" write
```
Use actual unresolved counts. For a selected QA run reuse its applicable `check-current` receipt, or set `QA_RUN_DIR` to the selected receipt’s exact directory and run `bun "${PARAX_ROOT}/bin/parax-qa-run.ts" check-current` with the applicable target revision. Keep its ID, original overall, actual currentness (including false/3), and reasons for the PR and handoff. If a required read fails, omit all three QA fields and report the diagnostic and its effect. Use `not_attached/NOT_APPLICABLE/false` only when no run was selected. Preserve actual test results in the summary. Use the writer's strict ledgerPath/records receipt.
- Use the checklist round’s actual `quality_score` and pass its complete `checklists` object unchanged. This includes forced checks run sequentially on a small diff.
- Keep an `error` entry for each affected checklist if reading the target or checklist material fails, or if dispatch fails to create a task. Only when no checklist was attempted and there is no error to record should you use `10.0` and omit `checklists` entirely.
- `cases` = this run's independent CASE check, using the same object shape as `/review`
  (`{"id":"S1","implemented":true,"asserted":true}`), one entry per `### S<n>` block with no
  omissions. Omit the whole field when CASE is absent or ship is standalone. Do not copy a prior
  `/review` row blindly: the pre-landing review must re-check current code and tests because this
  newer row supersedes the earlier review record. `cases` does not summarize full-plan completion;
  Step 8 and the findings/verdict carry obligations outside CASE.
- `findings` = array of per-finding records. Include it only when there are actual actions to preserve.
  Each entry records `action` and `confidence`; a skipped entry also requires `file`:
  `{"action":"auto-fixed|fixed|skipped","file":"path","confidence":N}`

Save the review output for the PR. Then use the optional PR feedback procedure of `${PARAX_ROOT}/skills/review/SKILL.md`: filter and protect feedback before use, carry actual dispositions, authorized replies and history receipts. No PR or applicable feedback skips this path; on read or protection failure report the error and continue independently. Verify fixes and refresh affected evidence before adversarial review.

---
