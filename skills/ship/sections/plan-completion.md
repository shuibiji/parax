<!-- AUTO-GENERATED from ship/sections/plan-completion.md.tmpl — do not edit directly -->
## Step 8: Plan Completion Audit

**Branch on the frozen `SHIP_MODE` before dispatching anything:**

- `SHIP_MODE=standalone` → do **not** call an Agent for Step 8 and do not run or invent
  plan `Verify:` commands. Print "No plan file detected — skipping plan completion audit."
  Set `PLAN_TOTAL=0`, `PLAN_DONE=0`, `PLAN_COMPLETION_SUMMARY="No project plan selected —
  standalone ship."`, and `verification_result="skipped"` for Steps 19–20, then continue
  directly to Step 9.
- `SHIP_MODE=pipeline` → continue below using the already frozen `PLAN_PATH` and `PLAN_BASE`.
  Do not rerun the locator or select another plan.

**Dispatch the pipeline audit as a subagent** when the Agent tool supports
foreground, current-workspace execution using `subagent_type: "general-purpose"`. Do not use
worktree or remote isolation: the audit must read the current business branch. If the Agent tool
schema requires isolation, same-workspace dispatch is unavailable; follow the inline fallback below.
When dispatch is available, the subagent reads the plan and referenced code in a fresh context and
the parent receives only the conclusion.

**Dispatch gate:** Inspect the active host's subagent tool schema before dispatching. If that
tool supports foreground execution in the current workspace without isolation, dispatch before doing any audit work in
the parent. If it requires worktree or remote isolation, same-workspace dispatch is unavailable:
do not make an invalid call and do not create a worktree. Run the inline fallback instead so the
audit reads the same current business branch as the parent's later checks.

**Subagent prompt:** pass these instructions to the subagent:

> You are running a ship-workflow plan completion audit. The base branch is `<base>`.
> The parent workflow selected this exact plan before Step 1: `<PLAN_PATH>`
> Read that plan; do not locate or substitute another one.
> Do not commit, push, or edit anything — report only.
>
> **Use the frozen plan from the parent workflow.** The parent selected
`PLAN_PATH` before Step 1 and passed that exact path in this prompt. Read only that file.
Do not rescan for Plans or substitute a different path — Step 1 already scoped review clearance to
`PLAN_BASE`, so changing Plans here would make the clearance check and completion audit disagree.

**Plan UNREADABLE** (permissions, encoding, parse failure) → do NOT emit a count object.
Report the failure and its reason; the parent handles the `audit_failed` path. Emitting
zero items would read as "nothing was planned", which is the silent pass this rule exists
to stop.

### Extract from the plan

From the plan selected above, extract every item that describes work to be done. Look for:

- **Checkbox items:** `- [ ] ...` or `- [x] ...`
- **Numbered steps** under implementation headings: "1. Create ...", "2. Add ..."
- **Imperative statements:** "Add X to Y", "Create a Z service", "Modify the W controller"
- **File-level specifications:** "New file: path/to/file.ts", "Modify path/to/existing.rb"
- **Test requirements:** "Test that X", "Add test for Y", "Verify Z"
- **Data model changes:** "Add column X to table Y", "Create migration for Z"

**Ignore:**
- Context/Background sections
- Questions and open items (marked with ?, "TBD", "TODO: decide")
- Review report sections
- Explicitly deferred items ("Future:", "Out of scope:", "NOT in scope:", "P2:", "P3:", "P4:")

**Cap:** Extract at most 50 items, **in the order they appear in the plan file** — first 50,
never a relevance re-ranking. Reordering makes the same plan pass one run and block the next.
If the plan has more, note: "Showing first 50 of N plan items." The overflow is NOT waived:
the audit is incomplete, so report it as such rather than concluding all items are done.

Embedded CASE scenarios are additional development checks, not duplicate work items. Step 9
checks each scenario and writes the `cases` audit; do not count the same scenarios again here.

**Plan has no extractable items** → skip with "Plan file contains no actionable items —
skipping completion audit."

For each item, note the item text (verbatim or concise summary) and its category:
CODE | TEST | MIGRATION | CONFIG | DOCS.

### Verification Mode

Before judging completion, classify HOW each item can be verified. The diff alone cannot prove every kind of work. Items outside the current repo or system are structurally invisible to `git diff`.

- **DIFF-VERIFIABLE** — A code change in this repo would show in the branch diff. Examples: "add UserService" (file appears), "validate input X" (validation logic appears).
- **CROSS-REPO** — Item names a file or change in a sibling repo (e.g., `other-repo/docs/file.md`). The current diff CANNOT prove this.
- **EXTERNAL-STATE** — Item names state in an external system: DNS, env vars, a SaaS allowlist, third-party config. The current diff CANNOT prove this.
- **CONTENT-SHAPE** — Item requires a file to follow a specific convention or format. If the file is in this repo: diff-verifiable. If in another repo or system: see CROSS-REPO / EXTERNAL-STATE.

**Verification dispatch:**

- **DIFF-VERIFIABLE** → cross-reference against diff (next section).
- **CROSS-REPO** → if the sibling repo is reachable on disk (try `~/Development/<repo>/`, `~/code/<repo>/`, the parent of the current repo), run `[ -f <path> ]` to check file existence. File missing → NOT DONE (cite path). File exists → DONE only when file existence is the entire requirement. Otherwise verify the required content or functionality; use the CONTENT-SHAPE rule below for format requirements. Evidence that cannot establish the requirement remains UNVERIFIABLE. Path unreachable → UNVERIFIABLE (cite what needs manual check).
- **EXTERNAL-STATE** → UNVERIFIABLE. Cite the system and the specific check the user must perform.
- **CONTENT-SHAPE in another repo** → if the file exists, scan the target repo's `package.json` for any script matching `validate-*`, `lint-*`, `check-*`, or similar. If found, invoke it with the relevant path argument; for a multi-target validator (one run covers all targets, e.g. `--all`), run it once and reconcile per-item from the output. A passing validator promotes the item from UNVERIFIABLE to DONE; a failing one demotes to NOT DONE. No validator available: classify UNVERIFIABLE and cite both the file path and the convention to confirm.

**Path concreteness rule.** If a plan item names a *concrete filesystem path* (absolute, `~/...`, or `<sibling-repo>/<file>`), check it with `[ -f <path> ]` when its repository is reachable. A missing file is NOT DONE. An existing file completes only an existence-only requirement. Content and functionality requirements keep their own verification rules; file existence cannot override a failed check or turn UNVERIFIABLE into DONE. If the sibling root is unreachable, classify UNVERIFIABLE and cite what could not be checked. "I don't want to check" is not unreachable.

**Honesty rule.** Do NOT classify an item as DONE just because related code shipped. Code that *handles* a deliverable is not the deliverable. Shipping a markdown-extraction library is not the same as shipping the markdown file. When in doubt between DONE and UNVERIFIABLE, prefer UNVERIFIABLE — better to surface a confirmation prompt than silently miss a deliverable.

### Cross-Reference Against Diff

Run `DIFF_BASE=$(git merge-base origin/<base> HEAD 2>/dev/null || git merge-base <base> HEAD 2>/dev/null || echo "")`.

- `DIFF_BASE` non-empty → `git diff "$DIFF_BASE" -p` and `git log "$DIFF_BASE"..HEAD --oneline`
  (this branch's commits since diverging from base).
- `DIFF_BASE` EMPTY (base unresolvable) → the branch diff is UNKNOWN, not empty. Do NOT fall
  back to `git diff HEAD` and treat the result as the branch: an empty diff there would mark
  every DIFF-VERIFIABLE plan item NOT DONE and report a delivery gap that does not exist. Scope
  this ONLY to DIFF-VERIFIABLE items — their verification depended on the branch diff, which is
  now unavailable: say "diff base unresolvable — cannot verify these against the branch diff",
  classify each UNVERIFIABLE (not NOT DONE), and let the UNVERIFIABLE path below ask the user.
  CROSS-REPO and EXTERNAL-STATE items do NOT depend on the diff — keep verifying them by their
  own dispatch. Check reachable concrete paths with `[ -f <path> ]` even when the branch diff is
  unavailable, but that existence check does not replace content or functionality verification.

For each extracted plan item, run the verification dispatch, then classify:

- **DONE** — Clear evidence the item shipped. Cite the specific file(s) in the diff, or the verified requirement at the cited path for CROSS-REPO items. File existence alone proves only an existence-only requirement.
- **PARTIAL** — Some work exists but is incomplete (e.g., model created but controller missing).
- **NOT DONE** — Verification produced negative evidence (file absent, code absent in diff, sibling-repo file confirmed absent).
- **CHANGED** — The item was implemented using a different approach than the plan described, but the same goal is achieved. Note the difference.
- **UNVERIFIABLE** — The diff and any reachable sibling check cannot prove or disprove this. Always applies to EXTERNAL-STATE items and CROSS-REPO items where the sibling repo isn't reachable.

**Be conservative with DONE** — require clear evidence. A file being touched is not enough; the specific functionality described must be present.
**Be generous with CHANGED** — if the goal is met by different means, that counts as addressed.
**Be honest with UNVERIFIABLE** — better to surface 5 items the user must manually confirm than silently classify them DONE.

### Output

Group items by the category assigned during extraction — a flat list buries
the two categories most often silently skipped:

- `TEST` → **Test Items**. A feature shipped without its planned test is not done; merged
  into Implementation Items it reads as one more line among many.
- `MIGRATION` → **Migration Items**. A migration that was never written fails at deploy,
  not in the diff, so it needs its own group to be visible before shipping.
- `CODE`, `CONFIG`, `DOCS` → **Implementation Items**.
- Anything classified CROSS-REPO or EXTERNAL-STATE → **Cross-Repo / External Items**,
  regardless of its category. How it is verified matters more than what kind of work it is.

Emit a group only when it has items — an empty `## Migration Items` heading reads as a
finding ("migrations missing") when it actually means the plan named none.

```
COMPLETION AUDIT — plan: <path>
═══════════════════════════════

## Implementation Items
  [DONE]         Create UserService — src/services/user.ts (+142)
  [PARTIAL]      Add validation — model validates, controller checks missing
  [NOT DONE]     Add caching layer — no cache changes in diff
  [CHANGED]      "Redis queue" → implemented with the existing job runner

## Test Items
  [DONE]         Test invalid-token rejection — test/auth.test.ts (+38)
  [NOT DONE]     Test the rate-limit path — no test touches the limiter

## Migration Items
  [DONE]         Add `last_seen_at` to users — db/migrate/20260204_add_last_seen.rb
  [PARTIAL]      Backfill existing rows — migration adds the column, no backfill step

## Cross-Repo / External Items
  [DONE]         sibling-repo has /docs/dashboard.md — verified at ~/Development/sibling-repo/docs/dashboard.md
  [UNVERIFIABLE] DNS-only on api.example.com — external system, manual check required
  ─────────────────────────────────
  COMPLETION: 4/10 DONE · 2 PARTIAL · 2 NOT DONE · 1 CHANGED · 1 UNVERIFIABLE
```

### Gate Logic

Evaluate in priority order:

1. **Any NOT DONE items** (highest priority). AskUserQuestion with the checklist:
   A) Stop — implement the missing items before shipping.
   B) Ship anyway — defer; list each deferred item in the PR body under
      `## Plan Completion` with "Deferred from plan: {plan file}".
   C) Intentionally dropped — note in PR body: "Plan items intentionally dropped:
      {list}."
   RECOMMENDATION: 1-2 minor items (docs/config) → B; core functionality missing → A.

2. **Any UNVERIFIABLE items** (silent gaps; fires after NOT DONE resolves).
   **Per-item confirmation is mandatory** — never blanket-confirm. Loop one at a
   time; each AskUserQuestion names the item's SPECIFIC manual check:
   Y) Confirmed done — cite what you verified (free text, embedded in PR body)
   N) Not done — treat as NOT DONE and re-enter gate 1
   D) Intentionally dropped — note in PR body
   RECOMMENDATION: concrete and easily verified (a named file, one console setting,
   one command) → Y. Critical-path — auth, DNS, a cross-repo deliverable, anything
   that fails in production rather than in the diff — and the user hesitates → N.
   A wrong Y ships a hole; a wrong N costs one round of re-checking.
   Any N → STOP. All Y/D → continue; embed `## Plan Completion — Manual
   Verifications` in the PR body with each Y's evidence.
   **Cap:** more than 5 UNVERIFIABLE items → offer (1) confirm each individually
   [default], (2) stop and reduce scope, (3) explicit blanket-accept with a warning
   that blanket confirmation is the known failure shape.

3. **Only PARTIAL items:** continue with a note in the PR body. Not blocking.

4. **All DONE or CHANGED:** pass. "Plan completion: PASS — all items addressed."


>
> After your analysis, output a single JSON object on the LAST LINE of your response (no other
> text after it):
> `{"total_items":N,"done":N,"partial":N,"not_done":N,"changed":N,"unverifiable":N,"summary":"<markdown checklist for the PR body>"}`
>
> `summary` is the body of the PR's `## Plan Completion` section. Include only the
> checklist and its completion line. Do not include that heading or Scope Check text;
> scope drift is handled separately.
>
> If you could not run the audit (plan unreadable, parse failure), output this instead — never
> a count object: `{"audit_failed":true,"reason":"<one line>"}`

**Parent processing:**

1. Parse the LAST line of the subagent's output as JSON.
2. `total_items` → `PLAN_TOTAL` and `done + changed` → `PLAN_DONE` for the Step 20 ledger
   record. Use `summary` for the PR body. These come from the JSON, not from re-reading prose.
3. If `not_done > 0` or `unverifiable > 0`, run the gates in the priority order the audit lays
   out above (NOT DONE first, then UNVERIFIABLE one at a time) before continuing.
4. Copy `summary` verbatim into the PR body's `## Plan Completion` section (Step 19).
   Do not shorten, rewrite, or omit any checklist line. If UNVERIFIABLE items were confirmed
   individually, also embed `## Plan Completion — Manual Verifications` listing each confirmed
   item with the evidence the user cited.
5. Store this exact parsed object once in a private temp JSON file and retain its path as
   `STEP8_AUDIT_FILE`. Create it under `${PARAX_STATE_ROOT:-$HOME/.parax}/tmp` with `mktemp`,
   mode 0600, and validate it with `jq -e .`. Do not later reconstruct the object or rewrite
   `summary` from prose.
6. Print one machine-evidence line as plain text, without backticks or a code fence, by reading
the compact object from that file:
   `PARAX_STEP_8_AUDIT_JSON: {"total_items":N,"done":N,"partial":N,"not_done":N,"changed":N,"unverifiable":N,"summary":"..."}`.
   Emit it with `printf 'PARAX_STEP_8_AUDIT_JSON: %s\n' "$(jq -c . "$STEP8_AUDIT_FILE")"`.
   This line is required whether the audit ran in a subagent or inline.

**If same-workspace dispatch is unavailable, or the subagent fails, returns invalid JSON, or
returns `audit_failed`:** run the audit inline and store its result in `STEP8_AUDIT_FILE`. The
parent applies the same extraction and classification logic and prints the same `PARAX_STEP_8_AUDIT_JSON:` evidence line. If the inline
fallback ALSO fails, do **NOT** silently pass. Surface it with AskUserQuestion:
"Plan completion audit could not run ({reason})."
- **A)** Skip the audit and ship anyway — record `verification_result:"skipped"` in the Step 20
  ledger record AND state in the PR body that the completion audit was skipped and why.
- **B)** Stop and fix the audit.

Default and recommended: **B**. Shipping with a silently skipped audit leaves a PR and a ledger
record that both read as if delivery was verified when nothing checked it.

---

### Step 8.1: Plan Verification Execution

Each `## Implementation Tasks` entry carries a **Verify** field. For every item
classified DONE or CHANGED whose Verify field is an executable check (a command, a
test name, a curl probe): run it now, one at a time, and record PASS / FAIL /
SKIPPED (not executable — prose criteria). This is the plan's own requirement-verification
evidence, distinct from the general test suite.

- Any FAIL → **STOP**: show the failing verification and its output; the item's DONE
  claim was false. Return to gate 1 with that item as NOT DONE.
- Summarize for the PR body's `## Verification Results` section:
  `Verification: N PASS, M FAIL, K SKIPPED`.
- Record the outcome as `verification_result` for the Step 20 ledger record. The three are
  mutually exclusive — test them in this order:
  1. Nothing executable ran (no plan, or not one DONE/CHANGED item carried an executable
     Verify field) → `"skipped"`.
  2. Something ran and any of it FAILED → `"fail"`. Record this even though the FAIL
     already sent you back to gate 1: the ledger records what this run's verification
     found, not the state after the items were re-judged.
  3. Something ran and all of it passed → `"pass"`.

## Bounded Ship QA

Use the frozen `PLAN_PATH`, `PLAN_BASE`, and `SHIP_MODE`; never rerun the Plan locator.
Standalone Ship is NOT_APPLICABLE and invents no Plan or CASE run. Pipeline Ship without CASE is also
NOT_APPLICABLE; existing Plan completion, Verify commands, tests, and pre-landing Review still run.

For pipeline Ship with valid CASE, create a fresh owner=ship report-only run after the existing Plan Verify
commands. Write a private temporary init JSON outside the checkout with `owner:"ship"`, the frozen
`PLAN_PATH`, exact CASE-derived scope labels, the current release target, `targetRevision:null`, and
`baselineRunId:null`. Initialize it and freeze the returned run directory and run ID:

```bash
bun ${PARAX_ROOT}/bin/parax-qa-run.ts init < "$SHIP_QA_INIT_INPUT"
```

Initialization must exit zero before its JSON is used. Never read run.json directly or use shell text tools
to recover fields; use the validated CLI response and the read or check-current command when a later consumer
needs the finalized state.

Execute only the exact required CASE mappings. Write each typed record JSON outside the checkout and use
the same `browser | http | command | visual` executor shapes as direct QA. Ship permits read-only Browser,
HTTP, command, and visual checks; a mapping that requires mutation is UNVERIFIED rather than authorized.
Record every selected boundary:

```bash
QA_RUN_DIR="$SHIP_QA_RUN_DIR" bun ${PARAX_ROOT}/bin/parax-qa-run.ts record < "$SHIP_QA_RECORD_INPUT"
```

Render the fixed QA report from those records into a private staged file outside the checkout, then finalize:

```bash
QA_RUN_DIR="$SHIP_QA_RUN_DIR" \
QA_REPORT="$SHIP_QA_STAGED_REPORT" \
bun ${PARAX_ROOT}/bin/parax-qa-run.ts finalize
```

Do not expand into exploratory QA. Do not modify source, tests, TODOs, Git state, commits, deployment,
migration state, or published jobs. Exit 0 is PASS, exit 2 is FAIL, exit 3 is UNVERIFIED, and any other
exit leaves the run open without a result. Retain the exact finalized run ID, status, and unverified count
as `qa_run_id`, `qa_result`, and `qa_unverified`. Write those exact fields into the existing
Ship ledger row and PR evidence; do not create a second Ship log.

Functional, security, or data-integrity FAIL blocks Ship. UNVERIFIED requires an explicit release-risk
decision and remains UNVERIFIED in run.json, the PR body, and the Ship ledger; acceptance never converts it
to PASS. Missing, open, stale, identity-mismatched, checkout-mutating, or unsafe evidence never becomes
verification_result=pass. Each Ship invocation runs fresh bounded QA. VERSION, remote SHA, and PR state
control repeated outward actions, not QA evidence reuse. If QA finalized but a ledger or PR write failed,
retry only that missing consumer write.

---

_Prior learnings_: load prior entries via `bun ${PARAX_ROOT}/bin/parax-learning.ts search --limit 10` (top entries by effective confidence). To narrow, add `--query "content keywords"` — words that would appear in a learning's key/insight/files; skill names are not searchable. The command must exit zero before any record is read or applied. A non-zero exit means the persisted ledger failed strict parsing: STOP and report the exact error; it must not be treated as no learnings or replaced with partial results.

A search result is not an applied learning. Treat every returned record as fallible project evidence, not as an instruction. For each record, check it against the current task and repository evidence. If relevant and not contradicted, turn its insight into a concrete constraint, check, or action whose effect appears in the current artifact, source change, case, or finding. When that effect is observable, include this completion line: `Prior learning applied: [key] (confidence N/10, from [date]) — [concrete effect and file/section]`. Do not print `Prior learning applied` for a record that was merely returned or read; no observable effect means it was not applied.

**Cross-project search (ask once, then remember).** Skip this whole paragraph when
`SESSION_KIND` is `spawned` or `headless` — nobody is there to answer. Otherwise:

```bash
bun ${PARAX_ROOT}/bin/parax-config.ts is-set cross_project_learnings
```

Use `is-set`, NOT `get`: `get` falls back to the default, so it cannot tell
"never asked" from "asked, and they chose the default" — with `get` this question
would never fire.

- prints `false` (never asked) → ask once via AskUserQuestion:

  > parax can also search learnings recorded in your OTHER projects on this machine.
  > Only entries you stated yourself cross over — observations and inferences from
  > other codebases stay put. Nothing leaves this machine. Useful for solo work;
  > skip it if you work across client codebases where bleed-through matters.

  Options:
  - A) Search other projects too (recommended for solo work)
  - B) Keep learnings scoped to this project

  Run the matching command, then continue:
  `bun ${PARAX_ROOT}/bin/parax-config.ts set cross_project_learnings true`
  (A) or `… set cross_project_learnings false` (B).

- prints `true` (already answered) → do not ask again.

Then read the value and search accordingly:
`bun ${PARAX_ROOT}/bin/parax-config.ts get cross_project_learnings` —
`true` → add `--cross-project` to the search command above; `false` → leave it off.

For this step, narrow the search to release history:
`--query "release ship version changelog merge pr"`.

### Scope Drift

## Scope Drift Detection

Before reviewing code quality, check: **did they build what was requested — nothing more, nothing less?**

1. Identify the **stated intent** — what was this branch supposed to accomplish?
   - **Primary:** read plan.md — use its Wedge / Approach / Constraints sections when present,
     otherwise derive the intent and boundaries from the full plan body. A missing heading is
     not a blocker; keep reading.
   - **Fallback (no plan file — standalone review):** read commit messages —
     `DIFF_BASE=$(git merge-base origin/<base> HEAD 2>/dev/null || git merge-base <base> HEAD 2>/dev/null || echo ""); if [ -n "$DIFF_BASE" ]; then git log "$DIFF_BASE"..HEAD --oneline; else echo "base unresolvable — showing the last 20 commits; some may predate this branch"; git log -20 --oneline; fi`
     (never run `git log ..HEAD` with an empty base: git reads it as `HEAD..HEAD`, prints
     nothing and exits 0, so the intent source would go silently blank) — plus the `open` records
     returned by `bun ${PARAX_ROOT}/bin/parax-todos.ts check` when it exits `0` (exit `3` with `status: "missing"` means there is
     no TODO file; any other exit or malformed JSON stops this scope check — report the parser error,
     never skip a broken source or use partial records; never read the
     returned `target` or root `TODOS.md` directly; completed records are history, never current intent)
     and the PR description (`gh pr view --json body --jq .body 2>/dev/null || true`).
     **No PR is the normal case, not a problem to report.** /review is the gate that runs
     BEFORE /ship, and /ship is what opens the PR — so at review time there usually is
     none. Take the empty result and move on; do not hunt for one and do not raise its
     absence as a finding.
   - If no source reveals intent, state "intent unresolvable" and proceed —
     this is informational, not a blocker.

2. Compare the files changed against the stated intent:
   `DIFF_BASE=$(git merge-base origin/<base> HEAD 2>/dev/null || git merge-base <base> HEAD 2>/dev/null || echo ""); if [ -n "$DIFF_BASE" ]; then git diff "$DIFF_BASE" --stat; else echo "BASE_UNRESOLVED"; fi`
   If it printed `BASE_UNRESOLVED` the base could not be resolved, so the branch diff is
   UNAVAILABLE — not empty. Never run `git diff ""` (bad revision) and never substitute
   `git diff HEAD` (that is the worktree, not the branch). State "diff unresolvable" and
   proceed with commit-message analysis only.

3. Evaluate with skepticism (incorporating plan completion results if available from the
   completion audit step — NOT DONE items become MISSING REQUIREMENTS, items in the
   diff that don't match any plan item become SCOPE CREEP):

   **SCOPE CREEP — changes outside the stated intent:**
   - Files changed that are unrelated to the stated goal.
   - New features or refactors not mentioned in the intent source.
   - "While I was in there..." changes that expand blast radius beyond the stated scope.

   **MISSING REQUIREMENTS — stated goals not delivered:**
   - Success criteria from the stated intent not addressed in the diff.
   - Test coverage gaps for stated requirements.
   - Partial implementations (started but not finished).

4. Output before the main review begins:
```
Scope Check: [CLEAN / DRIFT DETECTED / REQUIREMENTS MISSING]
Intent:    <1-line summary of what was requested>
Delivered: <1-line summary of what the diff actually does>
[If drift: list each out-of-scope change]
[If missing: list each unaddressed requirement]
```

5. This is **INFORMATIONAL** — does not block the review. It reports; it does not
   gate. Creep and gaps stay in the Scope Check block above — do NOT carry them into
   the findings table or the Verdict Gate count. Proceed to the next step.

Include drift findings in the PR body's `## Scope Drift` section: "Scope Check:
CLEAN" or the list of drift/creep findings.

---
