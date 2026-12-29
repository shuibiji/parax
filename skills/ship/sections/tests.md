<!-- AUTO-GENERATED from ship/sections/tests.md.tmpl — do not edit directly -->
## Step 4: Test Framework Bootstrap

**Detect existing test framework and project runtime:**

Read the project's existing CLAUDE.md and TESTING.md first. Use a documented suite command for this run and skip bootstrap. Only probe for missing evidence before considering a prior decline:

```bash
setopt +o nomatch 2>/dev/null || true  # zsh compat
# Detect project runtime
[ -f Gemfile ] && echo "RUNTIME:ruby"
[ -f package.json ] && echo "RUNTIME:node"
[ -f requirements.txt ] || [ -f pyproject.toml ] || [ -f manage.py ] && echo "RUNTIME:python"
[ -f pom.xml ] || [ -f build.gradle ] || [ -f build.gradle.kts ] && echo "RUNTIME:jvm"
[ -f go.mod ] && echo "RUNTIME:go"
[ -f Cargo.toml ] && echo "RUNTIME:rust"
[ -f composer.json ] && echo "RUNTIME:php"
[ -f mix.exs ] && echo "RUNTIME:elixir"
# Detect sub-frameworks
[ -f manage.py ] && echo "FRAMEWORK:django"
[ -f Gemfile ] && grep -q "rails" Gemfile 2>/dev/null && echo "FRAMEWORK:rails"
[ -f package.json ] && grep -q '"next"' package.json 2>/dev/null && echo "FRAMEWORK:nextjs"
# Check for existing test infrastructure
ls jest.config.* vitest.config.* playwright.config.* .rspec pytest.ini phpunit.xml 2>/dev/null
[ -f pyproject.toml ] && grep -q "pytest" pyproject.toml && echo "CONFIG:pyproject pytest"
ls -d test/ tests/ spec/ __tests__/ cypress/ e2e/ 2>/dev/null
[ -f Makefile ] && grep -E '^(test|check):' Makefile
[ -f package.json ] && jq -er '.scripts.test // empty' package.json
git ls-files | grep -E '(^|/)tests?\.py$|(^|/)test_[^/]+\.py$|_test\.(go|py|rb|ts|js|exs)$|\.(test|spec)\.[jt]sx?$|_spec\.rb$|Test\.(java|kt)$'
[ -f Cargo.toml ] && git grep -lF '#[test]' -- src

```

**If an existing suite is found** from its documented command, build target, test files or configuration:
Print "Test framework detected: {name} ({N} existing tests). Skipping bootstrap."
Inspect scripts, build targets and 2-3 existing test files. Keep their conventions for Step 7.
Use the known suite command. Only if it remains unclear, ask the user for the exact command and use the answer this run. Save it in CLAUDE.md `## Testing` only with permission and write access. **Skip the rest of
bootstrap.**

When no tests are found, read `bun "${PARAX_ROOT}/bin/parax-design.ts" audit bootstrap-status`. Report read errors and pause bootstrap only. If previously declined: Print "Test bootstrap previously declined —
skipping." **Skip the rest of bootstrap.**

**If NO runtime detected** (no config files found): Ask using the preamble's question rules for this host:
"I couldn't detect your project's language. What runtime are you using?"
Options: A) Node.js/TypeScript B) Ruby/Rails C) Python D) Go E) Rust F) PHP G) Elixir
H) JVM (Maven/Gradle) I) This project doesn't need tests.
If the user picks I, run `bun "${PARAX_ROOT}/bin/parax-design.ts" audit bootstrap-decline` and continue without tests.

**If runtime detected but no test framework — bootstrap:**

### B2. Research best practices

Use the host’s search tool to find current best practices for the detected runtime:
- `"[runtime] best test framework 2025 2026"`
- `"[framework A] vs [framework B] comparison"`

If search is unavailable, use this built-in knowledge table:

| Runtime | Primary recommendation | Alternative |
|---------|----------------------|-------------|
| Ruby/Rails | minitest + fixtures + capybara | rspec + factory_bot + shoulda-matchers |
| Node.js | vitest + @testing-library | jest + @testing-library |
| Next.js | vitest + @testing-library/react + playwright | jest + cypress |
| Python | pytest + pytest-cov | unittest |
| Django | pytest + pytest-django | `python manage.py test` |
| JVM (Maven/Gradle) | JUnit 5 + AssertJ | JUnit 5 only |
| Go | stdlib testing + testify | stdlib only |
| Rust | cargo test (built-in) + mockall | — |
| PHP | phpunit + mockery | pest |
| Elixir | ExUnit (built-in) + ex_machina | — |

### B3. Framework selection

Ask using the preamble's question rules for this host:
Name the detected runtime and the actual source of the options (current search results or the built-in table). Describe only supported test types and available packages.
A) [Primary]: [packages and project-specific rationale]
B) [Alternative]: [packages and rationale], only if available. Omit B for Rust or Elixir when using the built-in table.
C) Skip setup for now.
Recommend A based on the project context.

If user picks C → run `bun "${PARAX_ROOT}/bin/parax-design.ts" audit bootstrap-decline`. Tell user: "If you change your mind
later, run `bun "${PARAX_ROOT}/bin/parax-design.ts" audit bootstrap-clear` and re-run." Continue without tests.

If multiple runtimes detected (monorepo) → ask which runtime to set up first, with
option to do both sequentially.

Summarize dependencies, config, tests, CI, docs and named commit. Only perform authorized changes; a declined or undecided setup never claims tests ran. Report marker-save errors without discarding the choice.

### B4. Install and configure

1. Install the chosen packages (npm/bun/gem/pip/etc.)
2. Create minimal config file
3. Create directory structure (test/, spec/, etc.)
4. Create one example test matching the project's code to verify setup works, separate from B4.5

If package installation fails → debug once. If still failing → undo only this bootstrap's authorized dependency changes.
Warn user and continue without tests.

### B4.5. First real tests

Generate 1-5 real tests for existing code:

1. **Find recently changed files:** `git log --since=30.days --name-only --format="" | sort | uniq -c | sort -rn | head -10`
2. **Prioritize by risk:** Error handlers > business logic with conditionals > API
   endpoints > pure functions
3. **For each file:** Write one test that tests real behavior with meaningful
   assertions. Never `expect(x).toBeDefined()` — test what the code DOES.
4. Run each authorized test and any retry with its actual command, stable label and original working directory through the Step 5 evidence runner. Keep the exit and receipt. Passes → keep. Fails → fix once. Still fails → remove only a faulty trial test and disclose the gap; retain a real failure.

Never import secrets, API keys, or credentials in test files. Use environment
variables or test fixtures.

### B5. Verify

Bind the authorized full suite’s `LABEL`, `TEST_COMMAND` and repo-relative `SUITE_CWD` (`.` for the root). Start from the repository root and retain the actual exit and receipt, including after a repair.

```bash
(cd -- "./$SUITE_CWD" && bun --no-env-file "${PARAX_ROOT}/bin/parax-evidence.ts" run --label "$LABEL" -- "$TEST_COMMAND")
```

If the full suite fails, diagnose and fix once, then rerun. If it still fails, withdraw only this bootstrap’s changes and report the failure. Only a passing B5 permits B5.5 through B8. If B5 did not run or still fails, end bootstrap here and continue independent work under the existing gates.

### B5.5. CI/CD pipeline

```bash
ls .github/workflows/ .gitlab-ci.yml .circleci/ bitrise.yml 2>/dev/null
```

Preserve existing CI. For non-GitHub CI, skip generation and explain how to add the verified command to that pipeline, even if `.github/` exists.
Otherwise, only if a GitHub Actions test workflow is missing and creation is authorized, create `.github/workflows/test.yml` without overwriting an existing file:
- `runs-on: ubuntu-latest`
- Appropriate setup action for the runtime (setup-node, setup-ruby, setup-python, etc.)
- The same test command verified in B5
- Trigger: push + pull_request

### B6. Create TESTING.md

First check: If TESTING.md already exists → read it and update/append rather than
overwriting. Never destroy existing content.

Write TESTING.md with:
- State the full coverage goal, the changed behavior in scope and the actual verified results and gaps separately.
- Framework name and version
- How to run tests (the verified command from B5)
- Test layers: Unit tests (what, where, when), Integration tests, Smoke tests, E2E tests
- Conventions: file naming, assertion style, setup/teardown patterns

### B7. Update CLAUDE.md

First check: If CLAUDE.md already has a `## Testing` section → skip. Don't duplicate.

Append a `## Testing` section:
- Run command and test directory
- Reference to TESTING.md
- Test expectations:
  - Aim for full coverage of changed behavior. Distinguish that goal from the scope of this change and actual results.
  - When writing new functions, write a corresponding test
  - When fixing a bug, write a regression test
  - When adding error handling, write a test that triggers the error
  - When adding a conditional (if/else, switch), write tests for BOTH paths
  - Never commit code that makes existing tests fail

### B8. Commit

```bash
git status --porcelain -uall
```

Only commit if there are changes. Stage all bootstrap files (config, test directory,
TESTING.md, CLAUDE.md, .github/workflows/test.yml if created):
Use the parent’s named-file commit rule (Step 15); keep unrelated index entries and same-file hunks out. The message is `chore: bootstrap test framework ({framework name})`.

---

## Step 5: Run tests (on merged code)

After the merge, bind each authorized suite’s stable `LABEL`, exact documented or confirmed `TEST_COMMAND` and original working directory `SUITE_CWD` relative to the repository root (`.` for the root). Keep all three together through Steps 7 and 16. Start each invocation from the repository root:

```bash
(cd -- "./$SUITE_CWD" && bun --no-env-file "${PARAX_ROOT}/bin/parax-evidence.ts" run --label "$LABEL" -- "$TEST_COMMAND")
```

Keep each real exit, stream, log and record receipt separately; no test or authorization means no fake run. A runner usage error needs a corrected invocation, not triage as a failed suite. A storage warning does not change the command's actual exit. Do not read authentication files. Use this runner in the same suite directory for regression tests and authorized reruns after repairs.

**If any test fails:** Apply the Test Failure Ownership Triage. In T3, B (P0 TODO) or C (skip) lets independent work continue only. An unresolved real failure still blocks push at Step 16.

## Test Failure Ownership Triage

When tests fail, do NOT immediately stop. First, determine ownership.

### T1 — Classify each failure

Reuse the test output and any change evidence that still applies to the same base and worktree. Mark failures that already meet an in-branch criterion for T2 without reading more paths for them. If any failures remain, use one complete path list for the batch and collect only the missing parts. A complete list covers tracked changes from the branch point through the current worktree (both paths of a rename) and non-ignored untracked files. A full patch can supply the tracked paths; a commit-only summary misses worktree changes. A successful empty list is valid.

If a required read already failed for this target, keep its diagnostic and use the unknown-list rule below without retrying it. Otherwise, run only the commands you still need: the diff for missing tracked paths and ls-files for missing untracked paths. For the diff, use the known `DIFF_BASE` in the shell that runs it. If the reported base is empty, the tracked comparison is unavailable; use the unknown-list rule instead of running the diff. Look up the base only if it is needed and has not been checked. Run the whole block only when the base and both path lists are missing. Set `BASE_BRANCH` to the detected branch name in the shell that runs the lookup.

```bash
if DIFF_BASE=$(git merge-base "refs/remotes/origin/$BASE_BRANCH" HEAD 2>/dev/null || git merge-base "refs/heads/$BASE_BRANCH" HEAD) &&
   FILES=$(git -c core.quotePath=false diff --no-relative --no-renames --name-only "$DIFF_BASE" -- :/ && git -c core.quotePath=false ls-files --others --exclude-standard --full-name -- :/); then
  printf '%s\n' "$FILES"
else
  echo "BASE_UNRESOLVED"
fi
```

If a required command fails, report the Git diagnostic, discard partial output from that read, and treat the list as unknown.
`BASE_UNRESOLVED` means the branch's file list is **unknown**, NOT empty. Keep the evidence for failures already identified as in-branch. For the remaining failures, stop at T2 and say which changed-path information is missing.

For each failing test:

- **In-branch** — the failing test file itself was modified on this branch,
  OR the test output references code that was changed on this branch, OR you
  can trace the failure to a change in the branch diff.
- **Likely pre-existing** — neither the test file nor the code it tests was
  modified on this branch, AND the failure is unrelated to any branch change
  you can identify.
- **If ownership is ambiguous, report it as unknown and stop at T2.**
  Only classify as pre-existing when you are confident.

This classification is heuristic — use your judgment reading the diff and
the test output; you do not have a programmatic dependency graph.

### T2 — Stop for in-branch or unresolved failures

Stop any step that requires this verification to pass. Report the failures as the calling workflow requires. For each failure that meets a T1 in-branch criterion, cite the specific change that matched it. If the cause is already known, point to what needs fixing. If ownership is still unknown, say why.

### T3 — Handle pre-existing failures

Group failures only when the available evidence points to the same pre-existing problem. Handle independent problems separately.
List each failure with file:line and a brief error description.
Reuse an explicit decision already made for the same failure group in this run.
Otherwise ask using the preamble's AskUserQuestion Format, one question per undecided failure group:
- Title: "1 likely pre-existing test failure" for one failure, or "N likely pre-existing test failures" for N failures in this group.
- Options:
  A) Investigate and fix now (human ~2-4h / AI ~15min) — Completeness: 10/10
  B) Add as P0 TODO, fix after this branch lands — Completeness: 7/10
  C) Skip this group and continue the current workflow — Completeness: 3/10
- Recommendation: A (fix now while the context is fresh).

### T4 — Execute the chosen action

If **"Investigate and fix now"**:
- Root cause first, then minimal fix.
- Re-run the relevant tests and confirm that this group's tests pass before continuing. Report the actual results for other groups and follow the decision for each.
- If the caller and this run permit commits, commit only this fix separately with the message
  `fix: pre-existing test failure in <test-file>`. Otherwise leave the fix in the working tree.

If **"Add as P0 TODO"**: apply the following policy to this group.

Use this only after triage confirms that a pre-existing failure remains unresolved and the user explicitly chooses Add. Skip writes nothing. If this run already has a successful `add` receipt for the same failure and input, use that receipt without writing again. Otherwise, prepare the input below and run `add`. Keep the context on a single line: include the actual error, branch, command, and failing case. Use the host's file editor for the temporary JSON; assign its quoted absolute path to `TODO_INPUT` on a separate line before running the write command in the same shell call.

```json
{
  "component": "Tests",
  "title": "<specific unresolved failure>",
  "what": "<observable failure>",
  "why": "<user or release impact>",
  "context": "<actual error excerpt; branch; command; failing case>",
  "effort": "<S|M|L|XL>",
  "priority": "P0",
  "sourceKey": "<stable Skill, Plan or run, and failure identity>"
}
```

```bash
bun "${PARAX_ROOT}/bin/parax-todos.ts" add "$TODO_INPUT"
```

Do not create a placeholder, checkbox, or partial formal entry. Treat the pre-existing failure as non-blocking only once its P0 deferral is confirmed open by a new or unchanged receipt, or by the recovery rule below. The test itself still failed. If the receipt says `completed`, report the historical ID and the unrecorded open deferral. Keep the Add decision; do not reopen the item or invent another identity.

Keep the input, original diagnostic, decisions, and confirmed receipts when a TODO write fails. If the command was rejected before writing (for example, an invalid input path or JSON), report the failed attempt without another check and follow the caller's failure rule.

If the write result is unclear and a dependent step or retry needs it, pass `check` as the only argument to the same `parax-todos.ts` used for the write. Compare the intended state with the canonical result: use the known item ID and its intended fields for a single item, or the intended document for init or reorganize. For add, structured `open` and `completed` items omit `sourceKey`, though `content` may include an encoded `parax-todo-source` comment; matching text alone does not identify this finding's item. A missing file or an identifiable target lacking the intended change means the change is not present now. If the state is confirmed, use it without replaying the write. If identity, content, or the read is inconclusive, report the result as unknown and pause only what depends on it. Keep other successes and do not retry automatically.

If **"Skip"**:
- Continue with the workflow.
- Note in output: "Pre-existing test failure skipped: <test-name>"

**After triage:** If any in-branch failures remain unfixed, **STOP**. Do not proceed. If all
failures were pre-existing and each one got one of T3's three dispositions (fixed now, added
as a P0 TODO, or explicitly skipped), retain the failure and that disposition.

Then run the affected existing project eval suites only when authorized, before coverage. Failure stops delivery; record actual results, costs if known and unrun reasons for the PR.

---
