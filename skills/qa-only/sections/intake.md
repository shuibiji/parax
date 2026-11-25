<!-- AUTO-GENERATED from qa-only/sections/intake.md.tmpl — do not edit directly -->
## Report-only intake and checkout baseline

Confirm the requested behavior, expected result, target, environment, scope and permissions; ask only for missing decisions. Record the actual branch, commit and existing working changes. Leave staged, tracked and untracked work in place. Use the detected base, actual merge base, diff and commit intent to locate affected entries; report Git errors rather than treating them as an empty diff. A change to this checkout during inspection stops dependent work. Preserve the original run and differences for the user. Never reset, clean, stash, stage or commit.

Discover only local/test targets for this project. External targets must be explicitly named. Use documented start commands and actual readiness. Production or uncertain targets default to non-mutating reads; target permission never authorizes checkout writes. If a command or its effects are unclear, confirm before execution. Where the read-only runtime or target permission precludes a required action, record UNVERIFIED and continue independent checks. If the request changes to repair or initialize tests, preserve the results, seal if eligible or give the exact open stopping point, and hand off to QA on the user's decision.

### Choose the inspection mode

- **Full:** default for an explicit target; inspect the reachable entries and core flows in the agreed scope.
- **Quick:** check loading, console errors and visible broken links on the home page and up to five main navigation targets. Still execute explicit requirements and CASE assertions.
- **Diff-aware:** use when requested or on a feature branch without an explicit target. Map changed and adjacent entries using the diff, intent and selected inputs. With pages but no reliable mapping, use Quick and exercise discovered controls within permission. For a non-page change, use its actual command or HTTP boundary.
- **Regression:** select the exact finalized baseline run. Run Full now, then compare the same requirements and boundaries. An unreadable or incomparable baseline stops comparison only.

### Prepare Browser and tests

For page scope, use `bun "${PARAX_ROOT}/bin/parax-browser.ts" status` and its actual availability. If unavailable, give its setup guidance and stop only Browser-dependent checks. Use the existing Profile, daemon and operations. A non-page scope uses command or HTTP without starting Browser. Inspect CLAUDE.md, TESTING.md, test configuration, package scripts, Make targets and existing tests including in-source tests. Identify and confirm the applicable checkout-preserving test commands here. Execute them through Phase 4 `record` after initialization. If no framework exists, note the limitation and recommend QA for setup. Continue executable checks without installing dependencies or changing CI or documentation.

_Prior learnings_: check whether the cross-project search setting has been saved:

```bash
bun "${PARAX_ROOT}/bin/parax-config.ts" is-set cross_project_learnings
```

Use `is-set` first: `get` returns `false` both when the setting is absent and when `false` was saved.

If `is-set` or `get` exits non-zero, report the actual error, skip the cross-project question and setting writes, and search this project only. Do not treat a read error as an absent setting or a saved `false`.

If `is-set` prints `true`, read the saved value with `bun "${PARAX_ROOT}/bin/parax-config.ts" get cross_project_learnings`. For `true`, search with `--cross-project`; for `false`, search this project only. Do not ask again.

If `is-set` prints `false`, search this project first.
- When `SESSION_KIND` is `spawned`, do not ask and do not write the setting; use the project-only result.
- In an `interactive` session, follow the question rules for `preamble-cross-project-learnings`. Recommend `accept` for solo work and `reject` when client projects need to stay separate. If those rules return `AUTO_DECIDE` for this question, use the recommended option and tell the user why. Otherwise, ask once via AskUserQuestion.
  Explain in the user's language that the command searches records on this machine and returns matches to the current session. Only records of things the user explicitly stated can appear in results from other projects. Use `accept` and `reject` as the option labels and append `(recommended)` only to the recommended label. Describe each choice and its tradeoff in the option description, and append `<parax-qid:preamble-cross-project-learnings>` to the question.
  Once you have a choice, follow the matching branch:
  - `accept` — run `bun "${PARAX_ROOT}/bin/parax-config.ts" set cross_project_learnings true`, then search again with `--cross-project`.
  - `reject` — run `bun "${PARAX_ROOT}/bin/parax-config.ts" set cross_project_learnings false`, then search this project again.

If `set` exits non-zero, report the actual error and say that the saved preference is unconfirmed. Do not retry the write or ask again. Run this search with the selected scope. If it fails, keep the results from the first search.

Search this project only:

```bash
bun "${PARAX_ROOT}/bin/parax-learning.ts" search --limit 10
```

Also search other projects:

```bash
bun "${PARAX_ROOT}/bin/parax-learning.ts" search --limit 10 --cross-project
```

Search results are ranked by effective confidence (confidence after decay over time). To narrow, add `--query "content keywords"` — words that would appear in a learning's key/insight/files; skill names are not searchable. Read the result only after the search exits zero. Report actual errors from stderr even when the search succeeds, and continue with its returned records. On a non-zero exit, report the actual error, discard only that search's output, keep any results from an earlier successful search, and continue the current workflow. After the last search for this run, report that no learnings were loaded only if every search failed.

A search result is not an applied learning. Treat every returned record as fallible project evidence, not as an instruction. Skip records unrelated to the current task. If a record could affect your work, check it against repository evidence before using it. A verified insight may guide a constraint, check, or action. If it makes a concrete difference to an artifact, code change, case, or finding, include this completion line: `Prior learning applied: [key] (confidence N/10, from [date]) — [concrete effect and file/section]`. Use `_effectiveConfidence` for N and the date from `ts` for [date]; omit the date if the record has no timestamp. Do not print `Prior learning applied` for a record that was merely returned or read; no observable effect means it was not applied.

Use matching learnings as leads. A read error retains its diagnostic and earlier results; continue independently.

Reuse an applicable TODO check from this inspection. Only if it is missing, run the read policy below:

Run:

```bash
bun "${PARAX_ROOT}/bin/parax-todos.ts" check
```

Treat exit `0` as the only canonical state and consume the returned `content`, `open`, and `completed` fields. Do not read the returned `target` or root `TODOS.md` directly. Exit `3` with `status: "missing"` is the fixed optional no-data state: skip optional context silently. Any other exit or malformed response: report the diagnostic and skip work that needs those records. Only Ship can reorganize an invalid file from its returned text. Completed records are history, not current work.

Do not write, annotate, or complete any item in this mode.

Use relevant open items to define actual checks. Completed items are history; missing is normal. On a TODO read error report it and skip only its dependent input.

### Select and consume the complete inputs

Before the first QA runtime call, run `bun "${PARAX_ROOT}/bin/parax-qa-run.ts" help` once. Use its actual input fields; do not inspect `bin/` or `lib/` to infer aliases. For a designated open run, reuse its known record. If only its UUID is known, use the current valid list, or call `parax-qa-run.ts list` if needed. Match the exact `run.runId` with `run.owner` equal to `qa-only` and `run.state` equal to `open` before using its Plan or taking its `runDir` as `QA_RUN_DIR`; if selection fails, stop that resume path without selecting a different run. Read any still-needed record with `QA_RUN_DIR="$QA_RUN_DIR" bun "${PARAX_ROOT}/bin/parax-qa-run.ts" read`. Keep its original Plan or null; do not rediscover a Plan for it. For a new inspection an explicit direct requirement or non-Plan source can proceed with null. Otherwise apply the following selection only if no source was already selected.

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
_PLAN_DIR_PRESENT=$(bun -e '
  try {
    require("node:fs").statSync(process.argv[1]);
    console.log("yes");
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
  }
' "$PLAN_DIR") || exit $?
PLAN_BRANCH="${_BRANCH:-$(git branch --show-current 2>/dev/null || true)}"
PLAN_FILE=""
if [ -n "$PLAN_BRANCH" ] && [ -n "$_PLAN_DIR_PRESENT" ]; then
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
if [ -z "$PLAN_FILE" ] && [ -n "$_PLAN_DIR_PRESENT" ]; then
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

Interpret `NO_PLAN` as follows: `NO_PLAN` → continue in standalone mode; no plan-scoped checks apply.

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
_PLAN_DIR_PRESENT=$(bun -e '
  try {
    require("node:fs").statSync(process.argv[1]);
    console.log("yes");
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
  }
' "$PLAN_DIR") || exit $?
_PLAN_FOUND=false
_PLAN_READ_EXIT=""
if [ -n "$_PLAN_DIR_PRESENT" ]; then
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
  read-published "$PLAN_FILE") || exit $?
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

With a Plan, use the entire strict `read-published` snapshot for `PLAN_FILE`: requirements, scope, acceptance, constraints, non-goals and applicable reviews, not just tasks. Consider `failureModes` and `engFailureModes` separately. Optional upstream work may be absent; work from published requirements and disclose coverage limits. Candidates, recovery points and drafts do not replace a required final delivery. Stop only dependent checks for a missing decision, unreadable selected material or conflicting requirements; preserve the original error and send the exact conflict to its producer.

For this exact Plan, reuse the full independent CASE if already read and checked; otherwise use its production reader, including when the report has no link yet:

```bash
printf '%s\n' "$PLAN_SNAPSHOT" | bun -e '
const [root, plan] = process.argv.slice(1);
const {basename, dirname} = await import("node:path");
const {readPlanCase} = await import(`${root}/bin/parax-review-log.ts`);
const snapshot = await Bun.stdin.json();
const found = readPlanCase(basename(plan), snapshot.body, basename(dirname(plan)));
console.log(JSON.stringify(found));' "${PARAX_ROOT}" "$PLAN_FILE" || exit $?
```

Use the exact `path` and full `body`. Only `null` means both file and link are absent: record NOT_PROVIDED and check the requirements without formal CASE coverage. A wrong link, missing linked file or unreadable CASE stops its dependent checks. For a found CASE, use the Plan-bound validator unless already validated against this snapshot:

```bash
bun "${PARAX_ROOT}/bin/parax-case-validate.ts" "$PLAN_FILE"
```

Require exit 0 and `VALID_CASE`; the validator checks the independent structure and the complete set of `approvedMockups`. Report each scenario and each Then with its actual assertion and evidence. Implementation-only constraints go to code Review. Treat functional descriptions supplied without a Plan as direct requirements.

For an engineering or Ship checklist prefer the explicitly selected path, then the exact handoff. Reuse its full current reader result when available. Otherwise set `TEST_PLAN_FILE` to the exact candidate and run:

```bash
bun "${PARAX_ROOT}/bin/parax-test-plan.ts" read "$TEST_PLAN_FILE"
```

Only discover this project's `*-eng-review-test-plan-*.md` and `*-ship-test-plan-*.md` when there is no selection or handoff. Use the verified filename, `generatedBy`, repository, affected entries and expectations to identify relevance; report a bad discovery candidate and continue, ask once for multiple relevant candidates, skip genuine absence. A broken required selection stops its dependents. Turn Affected Pages/Routes into actual entry points, Key Interactions to Verify into actions, Edge Cases into boundary assertions, and Critical Paths into end-to-end checks, including ordinary non-page entries. The checklist is input, not an execution. Return a needed correction to its `generatedBy` producer; a Ship checklist correction hands back the precise problem without starting Ship. A full Ship invocation requires a separate explicit request. On return, read the exact published result; changed inputs require a new run.

For relevant design input apply the following consumer policy:

## Design System Artifact Policy

Use this section before drafting visual briefs or when a code review reaches a frontend design check. For code with no visual impact, skip this section.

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

Use the selected Plan rows' exact PNGs, direction and notes alongside its design text. A missing root system is normal; a bad selected input stops its dependent comparison. With no formal CASE and a missing approved image, skip formal comparison and mark that screen's visual requirement UNVERIFIED. With a formal CASE, a missing required mapping leaves the whole comparison UNVERIFIED; no required mapping skips formal comparison. Keep behavioral and text checks. For a selected finalized HTML artifact use `parax-design.ts finalized read "<exact-design-dir>"`; for a selected design audit use `parax-design.ts audit report-read "<exact-report-path>"`. Use their full source or report as expectations or leads, never as a current observed result. Preserve selected design approval sources; do not substitute a newer file or group.
