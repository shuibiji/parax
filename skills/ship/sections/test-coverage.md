<!-- AUTO-GENERATED from ship/sections/test-coverage.md.tmpl — do not edit directly -->
## Step 7: Test Coverage Audit

Before dispatch, inspect the full scoped diff. For a pure test diff, skip Step 7, tell the user no Ship checklist was produced, and go to Step 8 without dispatch, inline fallback or an audit object.

**Dispatch this step as a subagent** when the Agent tool supports foreground,
current-workspace execution using `subagent_type: "general-purpose"`. Do not use worktree or remote
isolation: generated tests must stay in the current workspace for the parent to commit. If the Agent tool
schema requires isolation, same-workspace dispatch is unavailable; follow the inline fallback below.
When dispatch is available, the audit runs in a fresh context window and the parent sees only the
conclusion, not intermediate file reads.

**Dispatch gate:** Inspect the active host's subagent tool schema before dispatching. If that
tool supports foreground execution in the current workspace without isolation, dispatch before doing any audit work in
the parent. If it requires worktree or remote isolation, same-workspace dispatch is unavailable:
do not make an invalid call and do not create a worktree. Run the inline fallback instead so any
generated tests land on the current business branch.

**Subagent prompt:** Pass the following instructions, substituting the remote base merged in Step 3 for `<comparison-ref>`. Include the exact scope, permission to write and run tests, and each authorized suite's Step 5 `LABEL`, `TEST_COMMAND` and repo-relative `SUITE_CWD` (`.` for the root). Include any restrictions or declined setup:

> You are running a ship-workflow test coverage audit. Run `git diff <comparison-ref>...HEAD`
> and include staged, unstaged and untracked in-scope changes. Write authorized tests only; never commit, edit production, push or create a PR. The parent owns named commits.
> Evaluate what was ACTUALLY coded (from the diff), not what was planned.
>
> **Framework detection:** Read CLAUDE.md's `## Testing` section first (authoritative
> when present); otherwise auto-detect from config files (jest/vitest/playwright/
> .rspec/pytest/phpunit) and test directories. With a declined bootstrap, analyze and diagram without adding tests. If generation needs initialization, return to Step 4 for approval.
>
> **0. Before-count:** count the tracked test files for the affected suites using their actual naming conventions.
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
> immediately when authorized; otherwise report the gap. Preserve a real failure for disposition.
>
> **4. Output an ASCII coverage diagram** covering code paths + user flows with
> ★-ratings, [GAP] markers, and a final line:
> `COVERAGE: N/M paths tested (X%) | QUALITY: ★★★:a ★★:b ★:c | GAPS: k`
> Fast path: all covered → "Step 7: All new code paths have test coverage ✓".
>
> **5. Generate tests for uncovered paths** (framework detected): error handlers and
> edges first; read 2-3 existing tests to match conventions; mock external deps;
> [→E2E] paths need authorized integration tests. Mark changed prompts, tool definitions and key model calls [EVAL]. Use the existing eval framework when authorized; without one mark manual evaluation, and disclose unrun cases. From the repository root, run authorized new tests and any approved repair rerun via `(cd -- "./$SUITE_CWD" && bun --no-env-file "${PARAX_ROOT}/bin/parax-evidence.ts" run --label "$LABEL" -- "$TEST_COMMAND")`. On failure correct once; if a trial test is faulty undo only that trial and mark the gap. Preserve actual product failures. Caps: 30 paths audited, 20 tests generated across code and flows, 2 minutes exploration per test. Describe omissions.
>
> **6. After-count:** use the same tracked-file criteria, accounting for newly added passing tests by name. Include the before/after counts, quality distribution, E2E/EVAL and gaps in `diagram`.
>
> Before the JSON, report each suite's test paths, label, exact command, working directory, actual exit and recorder receipt or save error. State why any tests were not run. List each passing test file once in `tests_added`.
> After your analysis, output a single JSON object on the LAST LINE of your response
> (no other text after it):
> `{"coverage_pct":N,"gaps":N,"diagram":"<full markdown coverage diagram for PR body>","tests_added":["path",...]}`

**Parent processing:**

1. Parse the audit's final JSON from dispatch or inline fallback. The parent reads `Minimum:`/`Target:` from `CLAUDE.md`’s `## Test Coverage` (defaults 60%/80%). At or above target, continue. At or above minimum but below target, ask whether to generate more tests, accept the risk, or mark the gap intentionally uncovered. Below minimum, ask whether to generate more tests or override. Unknown percentage stays -1; skip the percentage gate and disclose why.
2. Count actual test-generation rounds including the first, at most two total. On an authorized request, generate within the remaining limits, use the Step 5 recorder in the original suite directory, and reassess. If still below threshold when rounds are exhausted, ask for the applicable risk decision without offering another generation round; pause release until decided. Keep all passing named tests and their receipts. Retain the final actual percentage, gaps and user's decision separately for the PR; never raise coverage because the user accepted the gap.
3. Embed `diagram` verbatim in the PR body's `## Test Coverage` section (Step 19).
4. Match each `tests_added` path to its passing result before including it in the parent’s commit. Group tests with any pending implementation they require in Step 15; tests for already committed behavior may be committed separately. Report outstanding gaps and retain unknown coverage as -1. Print: `Coverage: {coverage_pct}%, {gaps} gaps. {tests_added.length} test files added.`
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
produce the same JSON object and `PARAX_STEP_7_AUDIT_JSON:` evidence line from that file. Do not block Ship on subagent failure. Partial
results are better than none. Disclose unknowns without manufacturing a successful audit.

After an actual audit and the coverage decision, prepare the Ship QA checklist even without a Plan, CASE, new tests or gaps. From the actual requirements, changed surfaces and observed tests write four nonempty arrays: `affectedPagesRoutes`, `keyInteractionsToVerify`, `edgeCases`, `criticalPaths`. Give the exact action and expected observation (including CLI/API for non-UI work); mark inapplicable items with reasons. The engineering checklist is input, not a substitute.

```bash
TEST_PLAN_SNAPSHOT=$(printf '%s' "$TEST_PLAN_INPUT" | bun "${PARAX_ROOT}/bin/parax-test-plan.ts" write --source ship) || exit $?
TEST_PLAN_FILE=$(printf '%s' "$TEST_PLAN_SNAPSHOT" | jq -er .path) || exit $?
printf '%s' "$TEST_PLAN_SNAPSHOT" | jq -er .body
```

The writer validates the rendered checklist before saving it atomically. Hand off the returned path and all four sections to QA/QA-only. A collision, validation or write failure pauses only checklist-dependent work; keep the audit. Reuse a successful snapshot, checking an uncertain save at its exact path only when needed. Refresh only if subsequent changes affect the checklist.

---
