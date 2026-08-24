<!-- AUTO-GENERATED from ship/sections/test-coverage.md.tmpl — do not edit directly -->
## Step 7: Test Coverage Audit

**Dispatch this step as a subagent** when the Agent tool supports foreground,
current-workspace execution using `subagent_type: "general-purpose"`. Do not use worktree or remote
isolation: generated tests and commits must land on the current business branch. If the Agent tool
schema requires isolation, same-workspace dispatch is unavailable; follow the inline fallback below.
When dispatch is available, the audit runs in a fresh context window and the parent sees only the
conclusion, not intermediate file reads.

**Dispatch gate:** Inspect the active host's subagent tool schema before dispatching. If that
tool supports foreground execution in the current workspace without isolation, dispatch before doing any audit work in
the parent. If it requires worktree or remote isolation, same-workspace dispatch is unavailable:
do not make an invalid call and do not create a worktree. Run the inline fallback instead so any
generated tests and commits land on the current business branch.

**Subagent prompt:** Pass the following instructions, with `<base>` substituted:

> You are running a ship-workflow test coverage audit. Run `git diff <base>...HEAD`
> as needed. **You may create and commit test files only** — the steps below tell you to
> write regression and coverage tests and commit them (`test: ...`). Never push, never
> open a PR, and never edit non-test files. If a fix outside a test file looks needed,
> report it instead of making it.
>
> 100% coverage is the goal — every untested path is a path where bugs hide.
> Evaluate what was ACTUALLY coded (from the diff), not what was planned.
>
> **Framework detection:** Read CLAUDE.md's `## Testing` section first (authoritative
> when present); otherwise auto-detect from config files (jest/vitest/playwright/
> .rspec/pytest/phpunit) and test directories. No framework → report that and stop
> (bootstrap is Step 4's job).
>
> **0. Before-count:** `find . -name '*.test.*' -o -name '*.spec.*' -o -name '*_test.*' -o -name '*_spec.*' | grep -v node_modules | wc -l`
>
> **1. Trace every codepath changed.** Read every changed file IN FULL (not just
> hunks). Follow the data: where input comes from, what transforms it, where it goes,
> what can go wrong at each step. Diagram every added/modified function, every
> conditional branch, every error path, every call into helpers (their branches
> count too), every null/empty/invalid edge.
>
> **2. Map user flows, interactions, and error states.** For each changed feature:
> the full user journey; interaction edges (double-submit, navigate-away mid-op,
> stale data, slow connection, two tabs); what the user SEES on each handled error
> (recoverable or stuck?); empty/zero/boundary states.
>
> **3. Check each branch against existing tests** — both code paths AND user flows.
> Quality rubric: ★★★ behavior + edge + error · ★★ happy path · ★ smoke check.
>
> **E2E decision matrix:** mark [→E2E] for flows spanning 3+ components, integration
> points where mocking hides real failures, and auth/payment/data-destruction flows;
> stick with unit tests for pure functions, internal helpers, single-function edges.
>
> **REGRESSION RULE (mandatory):** when the audit identifies a REGRESSION — existing
> behavior the diff broke with no covering test — write the regression test
> immediately. No question, no skipping. Commit as
> `test: regression test for {what broke}`. When uncertain, err toward writing it.
>
> **4. Output an ASCII coverage diagram** covering code paths + user flows with
> ★-ratings, [GAP] markers, and a final line:
> `COVERAGE: N/M paths tested (X%) | QUALITY: ★★★:a ★★:b ★:c | GAPS: k`
> Fast path: all covered → "Step 7: All new code paths have test coverage ✓".
>
> **5. Generate tests for uncovered paths** (framework detected): error handlers and
> edges first; read 2-3 existing tests to match conventions; mock external deps;
> [→E2E] paths get integration tests in the project's E2E framework. Run each test:
> pass → commit as `test: coverage for {feature}`; fail → fix once; still failing →
> revert, note the gap. Caps: 30 paths audited, 20 tests generated, 2-min per-test
> exploration. Test-only diff → skip Step 7 entirely: "No new application code paths
> to audit."
>
> **6. After-count** (same find command). For the PR body:
> `Tests: {before} → {after} (+{delta} new)`.
>
> **7. Coverage gate:** read CLAUDE.md `## Test Coverage` for `Minimum:`/`Target:`,
> defaults 60%/80%. >= target → PASS. >= minimum but < target → AskUserQuestion:
> A) generate more tests (max 2 passes) B) ship anyway (PR body notes "user accepted
> risk") C) mark intentionally uncovered. < minimum → AskUserQuestion: A) generate
> (max 2 passes) B) override ("Coverage gate: OVERRIDDEN at {X}%"). Percentage
> undetermined → skip the gate, never default to 0% or block.
>
> After your analysis, output a single JSON object on the LAST LINE of your response
> (no other text after it):
> `{"coverage_pct":N,"gaps":N,"diagram":"<full markdown coverage diagram for PR body>","tests_added":["path",...]}`

**Parent processing:**

1. Read the subagent's final output. Parse the LAST line as JSON.
2. Store `coverage_pct` (for Step 20 metrics), `gaps` (user summary), `tests_added`.
3. Embed `diagram` verbatim in the PR body's `## Test Coverage` section (Step 19).
4. Print: `Coverage: {coverage_pct}%, {gaps} gaps. {tests_added.length} tests added.`
5. Store this exact parsed object once in a private temp JSON file and retain its path as
   `STEP7_AUDIT_FILE`. Create it under `${PARAX_STATE_ROOT:-$HOME/.parax}/tmp` with `mktemp`,
   mode 0600, and validate it with `jq -e .`. Do not later reconstruct the object or redraw the
   diagram from prose.
6. Print one machine-evidence line as plain text, without backticks or a code fence, by reading
the compact object from that file:
   `PARAX_STEP_7_AUDIT_JSON: {"coverage_pct":N,"gaps":N,"diagram":"...","tests_added":[...]}`.
   Emit it with `printf 'PARAX_STEP_7_AUDIT_JSON: %s\n' "$(jq -c . "$STEP7_AUDIT_FILE")"`.
   This line is required whether the audit ran in a subagent or inline.

**If same-workspace dispatch is unavailable, or the subagent fails, times out, or returns
invalid JSON:** run the audit inline in the parent, store its result in `STEP7_AUDIT_FILE`, and
produce the same JSON object and `PARAX_STEP_7_AUDIT_JSON:` evidence line from that file. Do not block /ship on subagent failure — partial
results are better than none.

---
