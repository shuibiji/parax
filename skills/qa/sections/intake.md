<!-- AUTO-GENERATED from qa/sections/intake.md.tmpl — do not edit directly -->
## Prepare the target

Freeze the requested behavior, expected result, environment, target, allowed effects and selected boundaries. Source, config and project tests identify real entry points. Use the documented startup command and actual readiness signal. Discover only current-project local/test targets. Never kill an unidentified process or assume a deployed revision. For a production or uncertain environment default to non-mutating reads; each action with real effects needs permission for that target.

Check the actual branch, status and diff against the detected base. A failed diff is not an empty diff. For a resumed open QA, first use its exact inputs, existing report and evidence to identify approved, unfinished repair work; keep it in place. Clarify unknown ownership before resuming. For initial or unrelated dirty work, offer commit, stash or cancel, acting only on the choice. Stashing excludes that work from the checks; retain the exact stash and the restoration decision. Create no branch or worktree. Under an actual host write restriction, keep approved project writes, Git operations and TODOs pending with their inputs; continue allowed checks and state-directory records. Resume at the same step once writable; pending writes do not block exit.

| Inspection mode | Work to perform |
|---|---|
| Full | Default for a supplied target. Check reachable entry points and core flows within the agreed scope. |
| Quick | Smoke-test the landing page and up to five main navigation targets for load, console errors and visible broken links. Still verify explicit requirements and every bound CASE. |
| Diff-aware | Select on request or on a feature branch without a target. Map actual changes, intent and adjacent effects to entry points. If page locations remain unclear, use Quick and operate the controls discovered within permission. Use real commands or APIs for backend changes. |
| Regression | Use the selected exact finalized baseline ID. Inspect the current scope as Full; compare only after checks and dispositions. A bad or incomparable baseline stops just the comparison. |

Separately select the repair tier: Quick covers critical/high, Standard (default) adds medium, Exhaustive adds low/cosmetic. State the effect of a Quick request on each choice. Scope and permission always apply.

For a page scope check `parax-browser.ts status`; if unavailable, report its reason and existing setup route, and continue independent work without installing a browser. For a non-page scope, start no browser and invent no visual evidence. Read project test instructions, runtime/config, scripts or Make targets and existing tests (including in-source tests). Use the known command; only if unclear, ask, use the answer this run and save it in CLAUDE.md `## Testing` only with permission and write access.

With no test foundation, check `parax-design.ts audit bootstrap-status`; a prior decline skips setup. Confirm an unknown runtime; an explicit “no tests needed” or Skip uses `audit bootstrap-decline`. No choice pauses only setup. Research current options using available web search and present the choice before installation; for multiple runtimes select their order. If search is unavailable use the built-in choices: Ruby/Rails minitest/fixtures/capybara or rspec/factory_bot/shoulda-matchers; Node Vitest/Testing Library or Jest/Testing Library; Next.js Vitest/Testing Library/Playwright or Jest/Cypress; Python pytest/pytest-cov or unittest; Django pytest/pytest-django or Django TestCase; Go testing/testify or stdlib; JVM JUnit 5/AssertJ; Rust cargo test/mockall; PHP PHPUnit/Mockery or Pest; Elixir ExUnit/ex_machina. Separately obtain authorization for dependencies, config, tests, applicable CI, docs and an isolated setup commit. Only when writable, install the chosen framework; diagnose an install failure once and undo its dependency changes on continued failure. Cover 1–5 real error paths or branches in frequently changed files from the past 30 days, using fixtures. Run each test; correct a failing new test once, remove it on continued failure. Run the whole suite; if it still fails after one fix, withdraw this setup and keep the diagnostic. After success only, preserve existing CI, describe wiring for non-GitHub CI, or add the missing GitHub Actions test workflow on push and pull_request. Update TESTING.md with framework, command, conventions and coverage goal (100%); add a missing CLAUDE.md Testing section with the command, directories, documentation, and expectations for new behavior, branches, errors and regressions. Commit only approved setup files as `chore: bootstrap test framework (<framework>)`. This setup is separate from QA findings and fixes.

## Select the inputs after preparation and Prior Learnings

At this point run the main entry's Prior Learnings once before selecting inputs; reuse its result on return. Reuse the preparation TODO check if still applicable; otherwise use the read policy below.

Run:

```bash
bun "${PARAX_ROOT}/bin/parax-todos.ts" check
```

Treat exit `0` as the only canonical state and consume the returned `content`, `open`, and `completed` fields. Do not read the returned `target` or root `TODOS.md` directly. Exit `3` with `status: "missing"` is the fixed optional no-data state: skip optional context silently. Any other exit or malformed response: report the diagnostic and skip work that needs those records. Only Ship can reorganize an invalid file from its returned text. Completed records are history, not current work.

Do not write, annotate, or complete any item in this mode.

Open items can inform checks, completed ones are history, missing is normal, and errors affect only the relevant TODO work. Do not write TODOs here.

Before first use read `parax-qa-run.ts help` once; use the returned fields and do not inspect `bin/` or `lib/` to infer aliases. For a designated open run, reuse the selected record or match the exact `run.runId`, `run.owner` of `qa`, and `run.state` of `open` in the current list (`parax-qa-run.ts list` if needed). Stop recovery if it does not match. Use its original `run.plan.path` or `null`; skip standalone discovery for a resumed run.

For a new run, if explicitly asked to use only direct requirements or a non-Plan source, skip Plan discovery and use `planPath:null`. Otherwise use the standalone selection below. Supplementary material does not displace a selected primary Plan.

If the consumer allows standalone work and the user has explicitly chosen to complete this task
from direct requirements or an exact non-Plan source, use that consumer's existing standalone branch
and inputs. Do not run Plan discovery for that choice. An already adopted primary Plan remains
binding for its task when the user supplies supplementary non-Plan material; consume that material
through the consumer's existing input rules. If the user explicitly changes the requirement source,
follow the consumer's existing source-change rules. Dedicated Plan review and orchestration still
require a formal Plan.

**Select the exact project Plan once.** For work that needs Plan selection, apply this precedence in order:

1. If the user explicitly names a Plan path for this invocation, set `PLAN_FILE` to that exact path.
2. Otherwise, if the user asks to list Plans, says the selected or carried Plan is not the right one, or
   asks for an older Plan, use the candidate-listing block below, even when this workflow already
   carries a path.
3. Otherwise, if this workflow already carries an exact `PLAN_FILE` from an upstream step or the
   current session, keep it. Do not scan again.
4. Otherwise run the deterministic default-selection block. It selects the most recently modified
   canonical Plan for the current branch; when the branch has none, the most recently modified
   canonical Plan in the whole project. Equal modification times go to the later full path. It then
   strictly reads that exact path.

Published filenames separate the author and branch with `--`:
`{user}--{branch}-plan-{YYYYMMDD}-{HHMMSS}.md`. The branch search matches the complete branch
segment after that separator; never infer a branch from an ambiguous author/branch boundary.

An explicit or carried path that cannot be read is an error. Follow the failure handling below;
silently replacing it would act on a different requirement.

```bash
# PARAX_PLAN_DEFAULT_SELECTION_BEGIN
PLAN_DIR="${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG"
PLAN_BRANCH="${_BRANCH:-}"
if [ -z "$PLAN_BRANCH" ] && PLAN_BRANCH=$(git branch --show-current 2>/dev/null); then
  PLAN_BRANCH="${PLAN_BRANCH:-HEAD}"
fi
PLAN_FILE=""
if [ -n "$PLAN_BRANCH" ] && [ -e "$PLAN_DIR" ]; then
  PLAN_BRANCH_KEY=$(bun "${PARAX_ROOT}/bin/parax-slug.ts" branch "$PLAN_BRANCH") || exit $?
  _PLAN_CANDIDATES=$(find "$PLAN_DIR/" -maxdepth 1 -type f -name "*--$PLAN_BRANCH_KEY-plan-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9].md" -print) || exit $?
  PLAN_FILE=$(
    printf '%s\n' "$_PLAN_CANDIDATES" |
      LC_ALL=C grep -E '/[A-Za-z0-9._]+(-[A-Za-z0-9._]+)*--[a-z0-9]+(-[a-z0-9]+)*-plan-[0-9]{8}-[0-9]{6}\.md$' |
      LC_ALL=C sort -r |
      {
        _PLAN_NEWEST=""
        while IFS= read -r _PLAN_CANDIDATE; do
          if [ -z "$_PLAN_NEWEST" ] || [ "$_PLAN_CANDIDATE" -nt "$_PLAN_NEWEST" ]; then
            _PLAN_NEWEST="$_PLAN_CANDIDATE"
          fi
        done
        printf '%s\n' "$_PLAN_NEWEST"
      }
  )
fi
if [ -z "$PLAN_FILE" ] && [ -e "$PLAN_DIR" ]; then
  _PLAN_CANDIDATES=$(find "$PLAN_DIR/" -maxdepth 1 -type f -name '*--*-plan-*.md' -print) || exit $?
  PLAN_FILE=$(
    printf '%s\n' "$_PLAN_CANDIDATES" |
      LC_ALL=C grep -E '/[A-Za-z0-9._]+(-[A-Za-z0-9._]+)*--[a-z0-9]+(-[a-z0-9]+)*-plan-[0-9]{8}-[0-9]{6}\.md$' |
      LC_ALL=C sort -r |
      {
        _PLAN_NEWEST=""
        while IFS= read -r _PLAN_CANDIDATE; do
          if [ -z "$_PLAN_NEWEST" ] || [ "$_PLAN_CANDIDATE" -nt "$_PLAN_NEWEST" ]; then
            _PLAN_NEWEST="$_PLAN_CANDIDATE"
          fi
        done
        printf '%s\n' "$_PLAN_NEWEST"
      }
  )
fi
if [ -z "$PLAN_FILE" ]; then
  printf 'NO_PLAN\n'
else
  PLAN_SNAPSHOT=$(bun "${PARAX_ROOT}/bin/parax-plan.ts" \
    read-published "$PLAN_FILE") || {
    _PLAN_READ_EXIT=$?
    printf 'Plan read failed: %s\n' "$PLAN_FILE" >&2
    exit "$_PLAN_READ_EXIT"
  }
  printf 'PLAN_SELECTED=%s\n' "$PLAN_FILE"
  printf '%s\n' "$PLAN_SNAPSHOT"
fi
# PARAX_PLAN_DEFAULT_SELECTION_END
```

The mode's no-plan action preserves this task's required inputs. The standalone and skip exits apply
only when this task may proceed without a Plan. If this task explicitly requires a Plan and none is
available, stop only its Plan-dependent steps. Continue other independent work.

`NO_PLAN` → continue in standalone mode; no plan-scoped checks apply.

When the default selects a Plan, check it before telling the user about it.
Confirm that the parsed Problem Statement and goal match the current request or work. A filename,
branch, timestamp, or mtime is not proof of relevance. If they match, tell the user the exact filename
and its parsed `planBase.sections.problemStatement` before continuing. This is a notice, not another
approval gate. If they do not match, treat the result as `NO_PLAN` and follow the no-plan action
above; do not open the candidate list.

When step 2 applies, run this block once. It strictly parses every canonical project Plan before
displaying choices:

```bash
# PARAX_PLAN_CANDIDATE_LIST_BEGIN
PLAN_DIR="${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG"
_PLAN_FOUND=false
_PLAN_READ_EXIT=""
if [ -e "$PLAN_DIR" ]; then
  _PLAN_CANDIDATES=$(find "$PLAN_DIR/" -maxdepth 1 -type f -name '*--*-plan-*.md' -print) || exit $?
  while IFS= read -r _PLAN_CANDIDATE; do
    _PLAN_SNAPSHOT=$(bun "${PARAX_ROOT}/bin/parax-plan.ts" \
      read-published "$_PLAN_CANDIDATE") || {
      _PLAN_READ_EXIT="${_PLAN_READ_EXIT:-$?}"
      printf 'Plan read failed: %s\n' "$_PLAN_CANDIDATE" >&2
      continue
    }
    _PLAN_FOUND=true
    printf 'PLAN_CANDIDATE=%s\n' "$_PLAN_CANDIDATE"
    bun -e '
      const {planPath, planBase: {sections: {problemStatement}}} = await Bun.stdin.json();
      console.log(JSON.stringify({planPath, planBase: {sections: {problemStatement}}}));
    ' <<< "$_PLAN_SNAPSHOT" || exit $?
  done < <(
    printf '%s\n' "$_PLAN_CANDIDATES" |
      LC_ALL=C grep -E '/[A-Za-z0-9._]+(-[A-Za-z0-9._]+)*--[a-z0-9]+(-[a-z0-9]+)*-plan-[0-9]{8}-[0-9]{6}\.md$' |
      while IFS= read -r _PLAN_CANDIDATE; do
        _PLAN_STAMP="${_PLAN_CANDIDATE##*-plan-}"
        printf '%s\t%s\n' "$_PLAN_STAMP" "$_PLAN_CANDIDATE"
      done |
      LC_ALL=C sort -r |
      cut -f2-
  )
fi
if [ "$_PLAN_FOUND" = false ]; then
  if [ -n "$_PLAN_READ_EXIT" ]; then
    exit "$_PLAN_READ_EXIT"
  fi
  printf 'NO_PLAN\n'
fi
# PARAX_PLAN_CANDIDATE_LIST_END
```

Report the path and diagnostic for each Plan that failed to read. If other Plans were read successfully,
show those choices even when there were read errors. If directory enumeration fails or every candidate
fails to read, follow the failure handling below. If the block returns `NO_PLAN`, follow this mode's
no-plan action above.

For a successful, nonempty list, show each exact path with its parsed `planBase.sections.problemStatement`
and ask the user which Plan to use. Set `PLAN_FILE` to the path they choose.
Never choose a candidate by position, modification time, or `Supersedes`.

For an explicit path, a carried path, or a path chosen from the candidate list, strictly read that path
with the block below. The default-selection block already returned its strict snapshot; retain it
instead of running this block again.

```bash
PLAN_SNAPSHOT=$(bun "${PARAX_ROOT}/bin/parax-plan.ts" \
  read-published "$PLAN_FILE") || {
  _PLAN_READ_EXIT=$?
  printf 'Plan read failed: %s\n' "$PLAN_FILE" >&2
  exit "$_PLAN_READ_EXIT"
}
printf '%s\n' "$PLAN_SNAPSHOT"
```

**Handle query and read failures by the current task's dependency on the Plan.**
A non-zero exit ends that query or read. Report the actual diagnostic and failing path; preserve
the non-zero result. Discard partial paths from a failed directory scan and malformed content. Do not relabel errors
as `NO_PLAN` or automatically select another Plan.
- If the Plan is optional material, skip it and continue the consumer's existing independent work.
  Ask only for missing information needed to carry out the direct request.
- If the Plan is required for the current work, stop only the steps that depend on it and continue
  independent work. Preserve the confirmed requirement and exact target. A read failure does not
  release an already adopted primary Plan's requirement.
Apply this rule to explicit paths, upstream handoffs and default discovery alike.

For independent work that has not adopted a Plan, use the consumer's existing empty path, null or
none fields and skip Plan-dependent checks, reports and writebacks. Keep the failing path in the
diagnostic only; it is not a usable Plan binding.

Only retain a snapshot for the Plan this task adopts.
Each successful `read-published` call returns one canonical JSON snapshot. Retain that complete object as
`PLAN_SNAPSHOT`, set `PLAN_FILE` from its exact `planPath`, and use only its `body` and typed
fields for this run. If an optional field is `null`, it has no content. Do not reopen the durable file, call a
second node parser, rescan after selection, or use `Supersedes` to choose a Plan. Pass the same exact
`PLAN_FILE` through every remaining stage and downstream handoff.

Use the exact `PLAN_FILE` and its full `PLAN_SNAPSHOT`; if the selected path lacks a snapshot use `parax-plan.ts read-published` on it. Read the requirements, scope, acceptance, non-goals, constraints and applicable reviews. Keep `failureModes` and `engFailureModes` distinct. `implementationTasks` and delivered phase files are location hints; don't scan task files for requirements. Use partial formal results without requiring upstream reviews, and never substitute a candidate, draft or restore point. An unresolved expectation stops only dependent work.

For that Plan, keep a current full independent CASE result or obtain it from the producer:

```bash
printf '%s\n' "$PLAN_SNAPSHOT" | bun -e '
const [root, plan] = process.argv.slice(1);
const {basename, dirname} = await import("node:path");
const {pathToFileURL} = await import("node:url");
const {readPlanCase} = await import(pathToFileURL(`${root}/bin/parax-review-log.ts`).href);
const snapshot = await Bun.stdin.json();
console.log(JSON.stringify(readPlanCase(basename(plan), snapshot.body, basename(dirname(plan)))));' "${PARAX_ROOT}" "$PLAN_FILE"
```

Use its exact `path` and full `body`, even if the report is unfinished. For a present CASE, if not yet validated, run `parax-case-validate.ts` on the **formal Plan** to check structure and visual references against all approved mockup paths. A wrong link, missing referenced file or invalid content stops CASE-dependent work. Only absence of both file and link yields NOT_PROVIDED. Without a Plan, user examples remain direct requirements.

For an engineering or Ship checklist use the explicitly selected path, otherwise this invocation's delivered path. Only without either discover both `*-eng-review-test-plan-*.md` and `*-ship-test-plan-*.md` in this project's state directory. Reuse a current complete readback or run:

```bash
bun "${PARAX_ROOT}/bin/parax-test-plan.ts" read "$TEST_PLAN_FILE"
```

Use the reader's source and all four sections: Affected Pages/Routes, Key Interactions to Verify, Edge Cases, Critical Paths. Match actual entries, expected behavior and task; multiple applicable candidates need a choice. Bad optional candidates keep their errors while others proceed; a broken selected checklist stops only its dependent checks. When absent, continue with existing requirements. A written item supplies an expected check, never a PASS. Return a conflicting entry and exact path to its producer. Running full Ship requires a separate explicit request; don't produce a checklist here.

## Design System Artifact Policy

Read the root design system when the current step calls for it, including for visual briefs, UI planning or implementation, visual QA, and frontend design checks. Skip this read in code review for changes with no visual impact unless the step explicitly requires it.

```bash
bun "${PARAX_ROOT}/bin/parax-design.ts" system check
```

Exit zero with `status:"missing"` is the optional no-data state. Exit zero with
`status:"canonical"` returns the validated `project`, complete `content`, and all eight
fixed `sections`. A failed read does not mean missing. Report the actual error, leave the root file
untouched, and continue work that does not need it. Do not read root `DESIGN.md` directly.

When a Plan is selected, use `PLAN_SNAPSHOT.proposedDesign` and `PLAN_SNAPSHOT.approvedDesignDirection`
from the shared snapshot. A `null` field is absent. If a required Plan read fails, stop the work
that depends on that Plan; do not switch targets or reopen the Plan for separate section reads.

The fixed machine structure is `Product Context`, `Aesthetic Direction`, `Typography`,
`Color`, `Spacing`, `Layout`, `Motion`, and `Decisions Log` in that order. Semantic body
text follows the user's language. Use the available root system and selected Plan as context,
and apply the user's confirmed design choices.

This workflow is a consumer. Do not create or overwrite root `DESIGN.md`.
For a visual brief, follow the root system's style constraints. If it is missing, explore different
directions within the user's constraints and those of any selected Plan.
For a frontend design check, judge changes against the root system. Do not flag a pattern it endorses
as a design deviation. If the root system is missing, review the changes against general design principles.

Use the checked root DESIGN.md and applicable Plan design text. For each screen inspect the exact PNG in its final `approvedMockups` row with its `direction` and `notes`. Do not substitute another approved group. If missing, keep the path/error and textual requirements; mark only dependent visual work unverified. For extra approved provenance only use `parax-design.ts approval read` on the selected directory. For an explicitly selected HTML artifact use `parax-design.ts finalized read` for its full source and metadata; for a selected design audit use `parax-design.ts audit report-read`. These and prior Review/Implement results are context, never current execution evidence.

Reuse any selected open run and its still-applicable inputs. When inputs change, retain the old result, use the actual revised or newly published path, and create a new run for the new check. Never re-run an upstream producer unless explicitly requested.
