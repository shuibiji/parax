<!-- AUTO-GENERATED from ship/sections/plan-completion.md.tmpl — do not edit directly -->
## Step 8: Plan Completion Audit

**Dispatch this step as a subagent** using the Agent tool with `subagent_type: "general-purpose"`.
The subagent reads the plan file and every referenced code file in its own fresh context; the
parent gets only the conclusion. Do NOT run it inline — the plan plus the files it names would
crowd the parent context for the ten steps that follow.

**Subagent prompt:** pass these instructions to the subagent:

> You are running a ship-workflow plan completion audit. The base branch is `<base>`.
> Do not commit, push, or edit anything — report only.
>
> **Locate the plan.** If the user named a plan file in this conversation,
use that path — it is the most reliable signal, and it beats scanning because the branch
may carry several plans or the file may sit outside the default location. Otherwise scan
the standard way — plans are flat files keyed by the git branch:

```bash
setopt +o nomatch 2>/dev/null || true  # zsh compat
branch=$(git branch --show-current)
# On a detached HEAD $branch is empty, the glob misses, and the audit skips itself
# as if no plan existed. "No plan found" and "cannot tell" are different answers.
[ -z "$branch" ] && { echo "DETACHED_HEAD"; exit 1; }
# Locate via the shared command, not a raw glob. A glob on `*-<key>-plan-*.md` cannot
# tell `{user}-{a-b}` from `{user-a}-{b}`, so standing on `b` it also matches
# branch `a-b`'s plan — and `| head -1` would then silently audit the wrong plan.
bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-plan-locate.ts
```

Read the output lines:
- `NO_PLAN` → standalone mode, see below.
- One `PLAN: <path>` → that is the plan; use it.
- Several `PLAN:` lines → use the first (newest); they are all this branch's.
- Any `AMBIGUOUS: <path> (also explainable by: <keys>)` → the filename fits this branch
  AND another one. **Do NOT audit it silently.** If there is at least one unambiguous
  `PLAN:` line, use that and mention the ambiguous file was skipped. If ALL candidates are
  ambiguous, stop the audit and report: "plan file ambiguous between branches <keys> —
  rename one branch's plan, or pass the intended file explicitly." Auditing completion
  against another branch's plan produces a wrong verdict with no visible error.

**Then confirm the file is about this branch's work.** The locate command matches on the
filename and the branch key — that settles *which branches a name can belong to*, not
*what is written inside*. A plan renamed by hand, or copied over from another branch,
still carries a matching name while describing a different requirement. Read the first 20
lines and check the stated goal against the branch name and its commits:

```bash
head -20 "<plan-path>"
git log "$(git merge-base origin/<base> HEAD 2>/dev/null || echo HEAD)"..HEAD --oneline
```

- Opening lines describe this branch's work → proceed.
- Opening lines describe a **different project or feature** → treat it as no plan found:
  say "plan file <path> describes different work (<1-line summary>) — treating as no plan"
  and take the standalone path below. Auditing against someone else's requirements marks
  every real deliverable NOT DONE and every unrelated one missing.
- Genuinely unclear → proceed with the plan, and say the relevance check was inconclusive.
  This is a guard against the obviously-wrong file, not a second ambiguity gate.

**DETACHED_HEAD** (no branch checked out) → report it and stop the audit; a scan keyed by
branch cannot run without a branch, and an empty result here would read as "no plan".

**No plan file found → standalone mode:** skip this whole step with one line:
"No plan file detected — skipping plan completion audit." Continue to Step 9.

**Plan found but UNREADABLE** (permissions, encoding, parse failure) → do NOT skip and do
NOT emit a completion result, whichever way the plan was located. The plan exists, so
intent exists — an audit that cannot read it has not passed, it has failed to run. Report
the failure and its reason instead of any counts or summary; the caller's failure path
decides what happens next. Emitting zero items here would read as "nothing was planned",
which is the silent pass this rule exists to stop. When the path came from the user naming
it, say so and quote the path — do not fall back to scanning: they pointed at one file,
and auditing a different one is worse than reporting the failure.

### Extract from the plan

Read plan.md. Extract every item that describes work to be done. Look for:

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

**Cap:** Extract at most 50 items. If the plan has more, note: "Showing top 50 of N plan items."

Acceptance standards are NOT work items: case-file `### S<n>` scenarios are the review
phase's acceptance bar, checked scenario-by-scenario there. Do not count them here.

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
- **CROSS-REPO** → if the sibling repo is reachable on disk (try `~/Development/<repo>/`, `~/code/<repo>/`, the parent of the current repo), run `[ -f <path> ]` to check file existence. File exists → DONE (cite path). File missing → NOT DONE (cite path). Path unreachable → UNVERIFIABLE (cite what needs manual check).
- **EXTERNAL-STATE** → UNVERIFIABLE. Cite the system and the specific check the user must perform.
- **CONTENT-SHAPE in another repo** → if the file exists, scan the target repo's `package.json` for any script matching `validate-*`, `lint-*`, `check-*`, or similar. If found, invoke it with the relevant path argument; for a multi-target validator (one run covers all targets, e.g. `--all`), run it once and reconcile per-item from the output. A passing validator promotes the item from UNVERIFIABLE to DONE; a failing one demotes to NOT DONE. No validator available: classify UNVERIFIABLE and cite both the file path and the convention to confirm.

**Path concreteness rule.** If a plan item names a *concrete filesystem path* (absolute, `~/...`, or `<sibling-repo>/<file>`), it MUST be classified DONE or NOT DONE based on `[ -f <path> ]`. UNVERIFIABLE is only valid when the path is genuinely abstract ("Cloudflare DNS", "Supabase allowlist") or the sibling root is unreachable on this machine. "I don't want to check" is not unreachable.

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
  own dispatch (the Path concreteness rule still applies: a reachable concrete path is checked
  with `[ -f <path> ]` and classified DONE/NOT DONE, not swept into UNVERIFIABLE).

For each extracted plan item, run the verification dispatch, then classify:

- **DONE** — Clear evidence the item shipped. Cite the specific file(s) in the diff, or the verified path that exists for CROSS-REPO items.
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
  COMPLETION: 5/9 DONE · 1 PARTIAL · 1 NOT DONE · 1 CHANGED · 2 UNVERIFIABLE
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
> If you could not run the audit (plan unreadable, parse failure), output this instead — never
> a count object: `{"audit_failed":true,"reason":"<one line>"}`

**Parent processing:**

1. Parse the LAST line of the subagent's output as JSON.
2. `total_items` → `PLAN_TOTAL` and `done` → `PLAN_DONE` for the Step 20 ledger record. Use
   `summary` for the PR body. These come from the JSON, not from re-reading prose.
3. If `not_done > 0` or `unverifiable > 0`, run the gates in the priority order the audit lays
   out above (NOT DONE first, then UNVERIFIABLE one at a time) before continuing.
4. Embed `summary` in the PR body's `## Plan Completion` section (Step 19). If UNVERIFIABLE
   items were confirmed individually, also embed `## Plan Completion — Manual Verifications`
   listing each confirmed item with the evidence the user cited.

**If the subagent fails, returns invalid JSON, or returns `audit_failed`:** fall back to running
the audit inline (the parent applies the same extraction and classification logic). If the inline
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
SKIPPED (not executable — prose criteria). This is the plan's own acceptance
evidence, distinct from the test suite.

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

---

_Prior learnings_: load prior entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts search --limit 10` (top entries by effective confidence). To narrow, add `--query "content keywords"` — words that would appear in a learning's key/insight/files; skill names are not searchable. When one informs a step, note "Prior learning applied: [key] (confidence N/10, from [date])".

**Cross-project search (ask once, then remember).** Skip this whole paragraph when
`SESSION_KIND` is `spawned` or `headless` — nobody is there to answer. Otherwise:

```bash
bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-config.ts is-set cross_project_learnings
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
  `bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-config.ts set cross_project_learnings true`
  (A) or `… set cross_project_learnings false` (B).

- prints `true` (already answered) → do not ask again.

Then read the value and search accordingly:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-config.ts get cross_project_learnings` —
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
     nothing and exits 0, so the intent source would go silently blank) — plus `TODOS.md`
     (if it exists) and the PR description (`gh pr view --json body --jq .body 2>/dev/null || true`).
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
