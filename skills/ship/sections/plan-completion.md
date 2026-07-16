## Step 8: Plan Completion Audit

**Locate the plan** the standard way — plans are flat files keyed by the git branch:

```bash
setopt +o nomatch 2>/dev/null || true  # zsh compat
branch=$(git branch --show-current)
SLUG=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts 2>/dev/null || echo "unknown")
branch_safe=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts branch "$branch")
PLAN=$(ls -t ~/.parax/projects/$SLUG/*-${branch_safe}-plan-*.md 2>/dev/null | head -1)
CASE="$HOME/.parax/projects/$SLUG/${branch_safe}-plan-case.md"
[ -n "$PLAN" ] && echo "PLAN: $PLAN" || echo "No plan file detected"
[ -f "$CASE" ] && echo "CASE: $CASE"
```

**No plan file found → standalone mode:** skip this whole step with one line:
"No plan file detected — skipping plan completion audit." Continue to Step 9.

**Plan found but unreadable** (permissions, encoding) → skip with "Plan file found
but unreadable — skipping."

### Actionable Item Extraction

Read the plan file. Extract every actionable item — anything that describes work to
be done:

- **`## Implementation Tasks` entries** (the `T1 (P1)` task grammar — each carries
  Files and a Verify field; these are the primary items)
- **Checkbox items:** `- [ ] ...` or `- [x] ...` anywhere in the body
- **Contract obligations:** each `## Implementation Contract` error return
- **Case scenarios:** if the case file exists, each `### S<n>` block is an
  acceptance item (the case file IS the acceptance standard)

**Cap:** Extract at most 50 items. If the plan has more, note: "Showing top 50 of N
plan items — full list in plan file." For each item, note the item text (verbatim or
concise summary) and its category: CODE | TEST | MIGRATION | CONFIG | DOCS | CASE.

### Verification Mode

Before judging completion, classify HOW each item can be verified. The diff alone
cannot prove every kind of work:

- **DIFF-VERIFIABLE** — a code change in this repo would manifest in
  `git diff <base>...HEAD`.
- **CROSS-REPO** — the item names a file in a sibling repo. The current diff CANNOT
  prove this: if the sibling is reachable on disk, `[ -f <path> ]` decides DONE /
  NOT DONE; unreachable → UNVERIFIABLE (cite the manual check).
- **EXTERNAL-STATE** — the item names state in an external system (DNS, SaaS config,
  env vars, OAuth allowlists). Always UNVERIFIABLE — cite the system and the
  specific check the user must perform.

**Path concreteness rule.** If a plan item names a concrete filesystem path, it MUST
be classified DONE or NOT DONE from `[ -f <path> ]`. UNVERIFIABLE is only valid when
the path is genuinely abstract or the sibling root is unreachable. "I don't want to
check" is not unreachable.

**Honesty rule.** Do NOT classify an item as DONE just because related code shipped.
Code that *handles* a deliverable is not the deliverable. When in doubt between DONE
and UNVERIFIABLE, prefer UNVERIFIABLE — better to surface a confirmation prompt than
silently miss a deliverable.

### Cross-Reference Against Diff

Run `git diff origin/<base>...HEAD` and `git log origin/<base>..HEAD --oneline`.
For each extracted item, run the verification dispatch, then classify:

- **DONE** — clear evidence the item shipped; cite the specific file(s) in the diff.
- **PARTIAL** — some work exists but incomplete.
- **NOT DONE** — verification produced negative evidence.
- **CHANGED** — implemented via a different approach, same goal achieved; note the
  difference.
- **UNVERIFIABLE** — the diff and reachable checks cannot prove it either way; cite
  the specific manual verification the user must perform.

**Be conservative with DONE** — a file being touched is not enough. **Be generous
with CHANGED** — goal met by different means counts. **Be honest with
UNVERIFIABLE.**

### Output Format

```
PLAN COMPLETION AUDIT
═══════════════════════════════
Plan: {plan file path}

## Implementation Items
  [DONE]         <item> — <evidence file(s)>
  [PARTIAL]      <item> — <what exists, what's missing>
  [NOT DONE]     <item> — <negative evidence>
  [CHANGED]      <planned approach> → <actual approach>

## Test / Case Items
  [DONE]         <case S<n> or test item> — <covering test / passing behaviour>

## Cross-Repo / External Items
  [UNVERIFIABLE] <item> — <the manual check required>

─────────────────────────────────
COMPLETION: X/Y DONE, a PARTIAL, b NOT DONE, c CHANGED, d UNVERIFIABLE
─────────────────────────────────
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
   Any N → STOP. All Y/D → continue; embed `## Plan Completion — Manual
   Verifications` in the PR body with each Y's evidence.
   **Cap:** more than 5 UNVERIFIABLE items → offer (1) confirm each individually
   [default], (2) stop and reduce scope, (3) explicit blanket-accept with a warning
   that blanket confirmation is the known failure shape.

3. **Only PARTIAL items:** continue with a note in the PR body. Not blocking.

4. **All DONE or CHANGED:** pass. "Plan completion: PASS — all items addressed."

### Step 8.1: Plan Verification Execution

Each `## Implementation Tasks` entry carries a **Verify** field. For every item
classified DONE or CHANGED whose Verify field is an executable check (a command, a
test name, a curl probe): run it now, one at a time, and record PASS / FAIL /
SKIPPED (not executable — prose criteria). This is the plan's own acceptance
evidence, distinct from the test suite.

- Any FAIL → **STOP**: show the failing verification and its output; the item's DONE
  claim was false. Return to gate 1 with that item as NOT DONE.
- Summarize for the PR body: `Verification: N PASS, M FAIL, K SKIPPED`.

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
