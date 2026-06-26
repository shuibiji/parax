---
name: review
description: |
  Code-review phase, last in the pipeline. Review a requirement's implementation
  against its plan.md and scenarios.md; an APPROVE verdict closes the
  requirement (done). Reviews the implementation, not the plan.
  Use when asked to "review the code", "code review".
allowed-tools:
  - Bash
  - Read
  - Write
  - Edit
  - AskUserQuestion
  - Agent
triggers:
  - review the code
  - code review
  - 代码评审
preamble-tier: 3
metadata:
  sf-type: pipeline
  sf-module: review
  version: "3.0.0"
---

<!-- PREAMBLE (tier 3) -->
<!-- preamble:env -->
Self-check: verify `${CLAUDE_PLUGIN_ROOT}` exists and contains a `bin/` directory.
If not → stop. "Plugin not installed."
Resolve the project slug ONCE at entry:
`slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")`
and reuse it for every per-project store path: learnings + plan folders
under `~/.strictest-father/projects/{slug}/`. The slug is the stable key across sessions.
## Voice

Direct product and engineering judgment, compressed for runtime.

- Lead with the point. Say what it does, why it matters, and what changes.
- Be concrete. Name files, functions, line numbers, commands, outputs, and real numbers.
- Tie technical choices to user outcomes.
- Be direct about quality. Bugs matter. Edge cases matter. Fix the whole thing.
- Sound like a builder talking to a builder, not a consultant presenting to a client.
- No em dashes. No AI vocabulary: delve, crucial, robust, comprehensive, nuanced,
  multifaceted, furthermore, moreover, additionally, pivotal, landscape, tapestry,
  underscore, foster, showcase, intricate, vibrant, fundamental, significant.
- The user has context you do not: domain knowledge, timing, relationships, taste.
  Cross-model agreement is a recommendation, not a decision. The user decides.
## Completion Status Protocol

When completing a skill workflow, report status using one of:
- **DONE** — completed with evidence.
- **DONE_WITH_CONCERNS** — completed, but list concerns.
- **BLOCKED** — cannot proceed; state blocker and what was tried.
- **NEEDS_CONTEXT** — missing info; state exactly what is needed.

Escalate after 3 failed attempts, uncertain security-sensitive changes, or scope
you cannot verify. Format: `STATUS`, `REASON`, `ATTEMPTED`, `RECOMMENDATION`.
## Search Before Building

**Core rule: every claim needs evidence.** Whether the user says it or you propose
it — answer: what's the source? Has anyone done this? Has anyone pointed out a
problem with it?

**Three-layer verification:**

1. **Layer 1 (Established convention)** — official docs exist: cite directly.
2. **Layer 2 (Emerging practice)** — no stable consensus: cite source, mark "for reference".
3. **Layer 3 (First principles)** — docs absent: reason from first principles, mark as
   "first-principles inference".

**Valid evidence:**

| Type | Required content |
|------|-----------------|
| Source code | file path + line number + code snippet |
| Official docs | URL + direct quote |
| Official issue | URL + issue number + key reply |

No assumptions, no conclusions before asking. One question at a time.
## Pipeline

SF work flows through a fixed-phase pipeline. Each phase has a corresponding
skill and consumes specific artifacts in the plan folder.

`plan → autoplan → scenarios → implement → review`

- **plan** — the only writer of the plan folder + locked plan.md.
- **autoplan** — dispatches sub-reviews inline; writes unified `## REVIEW REPORT` to plan.md.
- **plan-review** — 7-dimension audit; each finding → AskUserQuestion → Edit plan.md directly.
- **eng-review** — 6-dimension technical audit; same interactive Edit pattern.
- **scenarios** — writes per-plan behavior scenarios (scenarios.md).
- **implement** — one plan = one branch + commits tagged [<plan-id>].
- **review** — per-plan code review; writes review-{dt}.md; APPROVE unlocks done.

On high-risk ambiguity (architecture choices, data model decisions, destructive
operation scope, missing critical context): stop immediately, state the ambiguity
in one sentence, present 2-3 options with trade-offs, and ask the user.
## Routing Setup

First run, once per project: if the project root CLAUDE.md has no
`## Skill routing` section AND no marker file at
`~/.strictest-father/projects/{slug}/routing-declined` exists, offer
(AskUserQuestion) to add the routing block.

- Accept → append the block below to `./CLAUDE.md` (optionally git add + commit).
- Decline → `touch ~/.strictest-father/projects/{slug}/routing-declined`.

Skip silently if already present or declined.

The routing block to append:

```markdown
## Skill routing

When the user's intent matches a phase below, invoke the matching strictest-father skill.

Routing rules:
- plan → invoke /strictest-father:plan
- autoplan → invoke /strictest-father:autoplan
- scenarios → invoke /strictest-father:scenarios
- implement → invoke /strictest-father:implement
- review → invoke /strictest-father:review
- learn → invoke /strictest-father:learn
```
## Context Recovery

On resume or after compaction, restore work state from the filesystem — state is
the plan folder + git, never a separate registry:

1. **Which plan** — `bun ${CLAUDE_PLUGIN_ROOT}/bin/plan-current.ts <slug> "$(git branch --show-current)"`
   → the current plan on the branch you are on. Empty = nothing in flight here.
   (Note: a detached HEAD also returns empty — plans are branch-keyed. If
   `git branch --show-current` is empty, warn the user to switch to a branch.)

2. **What phase** — look at that plan's folder + git:
   - `plan.md` → planned (locked why-snapshot).
   - plan.md has `## REVIEW REPORT` section with PASS verdict → reviewed; /scenarios or /implement ready.
   - `scenarios.md` → behaviour spec written; /implement ready.
   - `[<plan-id>]` commits on the branch (`git log --grep`) → implementation under way.
   - `latestCodeReviewClean: true` in the ledger (`bun ${CLAUDE_PLUGIN_ROOT}/bin/journal-status.ts <plan-dir>`)
     → reviewed and closed (done); a clean-but-contradictory review row does NOT count.
     The `review-<dt>.md` written alongside is its human report.
## Project Environment Discovery

Skills run inside the USER'S project — its stack is unknown at build time.
Discover, never assume:

- Read the project's build config (package.json / pyproject.toml / pom.xml /
  build.gradle / Cargo.toml / go.mod / Gemfile / Makefile ...) to find the real
  test / lint / typecheck commands.
- Never guess a runner from habit. Still uncertain after reading → ask the user.
- Prefer what the project already defines (script entries, CI config, Makefile
  targets) over inventing a new command line.
<!-- /PREAMBLE -->

Review one requirement's implementation against the standard it was built to:
its plan.md (the boundaries) and its scenarios.md (the acceptance bar).
The verdict closes the requirement: APPROVE = done; BLOCKED = unresolved ASK finding.
Code-level fixes can be completed inside review with /tdd discipline; design holes → fix directly in plan.md.
Every finding cites `file:line` — "looks fine" is not a finding.

## Test Failure Ownership Triage

When tests fail, do NOT immediately stop. First, determine ownership:

1. **Get the files changed on this branch:**
   `git diff origin/<base>...HEAD --name-only`

2. **Classify each failure:**
   - **In-branch** — the failing test file was modified on this branch, OR the
     test output references code changed on this branch.
   - **Likely pre-existing** — neither the test file nor the code it tests was
     modified on this branch.
   - **When ambiguous, default to in-branch.** It is safer to stop than to ship
     a broken test.

3. **Handle:**
   - In-branch → **STOP.** Show them. Do not proceed.
   - Pre-existing → ask the user: fix now / file a TODO / skip.

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/learning-search.ts learning-export.ts learning-stats.ts learning-prune.ts <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

---

## Step 0 — Pre-flight

1. **Locate the plan.** Plans are folders keyed by the git branch they were
created on (plan id = USER-BRANCH-DATETIME). Locate by the branch you are on now,
not by global recency (no backlog, no status registry).
- Dispatched, or a plan id was given → use it directly.
- Otherwise → read the current branch and list the plans on it:
  `branch=$(git branch --show-current)`
  `bun ${CLAUDE_PLUGIN_ROOT}/bin/plan-list.ts <slug> "$branch"` → plan ids on this
  branch, newest first (empty = none). The script sanitizes the branch the same way
  it did at plan time, so the match is exact.
  - **branch is empty (detached HEAD)** → STOP. "Detached HEAD — no branch to
    locate a plan on. Switch to a branch first (`git checkout <branch>` or
    `git switch <branch>`). Without a branch the skill cannot tell which plan
    you are working on."
  - **0 lines** → STOP. "No plan on branch <branch> — run /plan, or switch to the
    branch whose plan you meant."
  - **1 line** → use it. State "Working on: <plan-id>".
  - **2+ lines** (several plans on this branch — common when several were planned on
    main) → do NOT auto-pick the newest. AskUserQuestion: show the candidates
    (id + datetime) and let the user choose which to work on.

Whether that plan is at the right phase for THIS step is decided by this
skill's own gate below (not here).

2. **Gate: is there an implementation to review?**
   `git log --grep "[<plan-id>]" --fixed-strings` — are there tagged commits?
   - None → STOP. "Nothing implemented yet — run /implement first."

3. **Probe /codegraph.** Call `/codegraph` (it owns the probe).
   Available → use callers/impact/explore for the audit. Unavailable → degrade to
   Glob + Read + grep, mark degraded findings 🟡. Degradation does NOT block.

---

## Step 1 — Assemble what to review

- **The change**: this plan's commits only — `git log --grep "[<plan-id>]" --fixed-strings -p`
  (NOT `git diff <base>...HEAD`, which on a branch carrying several plans would pull in the
  sibling plans' changes). You MUST Read the FULL files the diff touches — not just the hunks,
  and not a `head`/preview slice. A defect hides in code the hunk doesn't show (e.g. a sibling
  branch that doesn't handle a newly added enum value).
- **The acceptance bar**: `scenarios.md` (if present — the behaviours it must satisfy).
- **The boundaries**: plan.md `## Narrowest Wedge` + `## Constraints`.
- **Prior findings**: `bun ${CLAUDE_PLUGIN_ROOT}/bin/journal-status.ts <reqDir>` → if an
  eng-review record exists, read its substance from the plan.md BODY sections —
  `## Implementation Contract` (the contract the code must honour), `## Failure Modes`
  (failure/security points), `## Implementation Tasks` — and confirm they were honoured.
  The `## REVIEW REPORT` is only the thin status table, not the substance. (If no review
  records exist, warn — the implementation was built without prior review.)

---

## Scope Drift Detection

Before reviewing code quality, check: **did they build what plan.md asked — nothing more, nothing less?**

1. Read plan.md for the **stated intent**: the Wedge, Approach, and Constraints sections.
   These define what this requirement was supposed to accomplish and what it must not touch.
2. Assemble THIS PLAN's diff: `git log --grep "[<plan-id>]" --fixed-strings -p` (this plan's
   tagged commits only, not the whole branch — sibling plans on the same branch are out of scope here).
3. Compare the files changed against the stated intent, with skepticism:

   **SCOPE CREEP — changes the plan did not ask for:**
   - Files changed that are unrelated to the Wedge.
   - New features or refactors not mentioned in Approach.
   - "While I was in there..." changes that expand blast radius beyond Constraints.

   **MISSING REQUIREMENTS — plan goals not delivered:**
   - Success criteria from plan.md not addressed in the diff.
   - Test coverage gaps for stated requirements.
   - Partial implementations (started but not finished).

4. Output before the main review begins:
```
Scope Check: [CLEAN / DRIFT DETECTED / REQUIREMENTS MISSING]
Intent:    <1-line summary of what plan.md requested>
Delivered: <1-line summary of what the diff actually does>
[If drift: list each out-of-scope change]
[If missing: list each unaddressed success criterion]
```

5. This is **INFORMATIONAL** — it does not block the review by itself. Carry any creep or
   gap into the findings table with its own confidence score, then proceed.

---

## Plan Completion Audit

Before judging code quality, confirm every actionable item in plan.md actually shipped. A
file being touched is not proof — the specific functionality described must be present.

### Extract actionable items

Read plan.md. Extract every item that describes work to be done: checkbox items, numbered
implementation steps, imperative statements ("Add X", "Create Z"), file-level specs ("New
file: …"), test requirements, data-model changes. **Ignore** Context/Background, open
questions (TBD / "TODO: decide"), and explicitly deferred items ("Out of scope", "NOT in
scope", "P2/P3"). Cap at 50 items. For each, note its text + category (CODE | TEST |
MIGRATION | CONFIG | DOCS). No actionable items → "Plan has no actionable items — skipping."

### Classify how each item is verifiable

- **DIFF-VERIFIABLE** — a code change here would show in this plan's commits (`git log --grep "[<plan-id>]" --fixed-strings -p`).
- **CROSS-REPO** — names a path in a sibling repo; the current diff cannot prove it.
- **EXTERNAL-STATE** — names state in an external system (DNS, env vars, a SaaS allowlist).

**Path concreteness rule:** if an item names a concrete filesystem path (absolute, `~/…`,
or `<sibling-repo>/<file>`), it MUST be DONE or NOT DONE based on `[ -f <path> ]`.
UNVERIFIABLE is only valid for genuinely abstract external state or an unreachable sibling
repo. "I don't want to check" is not "unreachable."

### Cross-reference against the diff

Run `git log --grep "[<plan-id>]" --fixed-strings -p` and `... --oneline` (THIS PLAN's commits only,
not the whole branch — sibling plans on the same branch must not count as this plan's delivery).
For each item classify:
- **DONE** — clear evidence it shipped; cite the file(s) in the diff or the verified path.
- **PARTIAL** — some work exists but is incomplete (model created, controller missing).
- **NOT DONE** — verification produced negative evidence (file absent, code absent in diff).
- **CHANGED** — implemented by a different approach than the plan, same goal achieved; note it.
- **UNVERIFIABLE** — the diff and any reachable sibling check cannot prove it; cite the exact
  manual check the user must run.

Be conservative with DONE (require clear evidence — handling a deliverable is not the
deliverable). Be generous with CHANGED (goal met by other means counts). Be honest with
UNVERIFIABLE (better to surface 5 manual confirmations than silently mark DONE).

### Output

```
PLAN COMPLETION AUDIT — <plan-id>
  [DONE]         Create UserService — src/services/user.ts (+142)
  [PARTIAL]      Add validation — model validates, controller checks missing
  [NOT DONE]     Add caching layer — no cache changes in diff
  [CHANGED]      "Redis queue" → implemented with the existing job runner
  [UNVERIFIABLE] DNS-only on api.example.com — external, manual check required
  ─────────────────────────────────────────
  COMPLETION: 5/9 DONE · 1 PARTIAL · 1 NOT DONE · 1 CHANGED · 2 UNVERIFIABLE
```

### Gate

- **NOT DONE items** → these were planned but are missing. Carry each into the Verdict Gate
  as an ASK finding; a core item NOT DONE blocks APPROVE until the user decides (implement
  now, or explicitly drop from scope).
- **UNVERIFIABLE items** → confirm each ONE AT A TIME via AskUserQuestion with its *specific*
  manual check (never one blanket "did you check everything?"). An unconfirmed deliverable
  carries into the verdict as an open finding.

---

## Cross-Review Dedup

Before classifying this round's findings, check whether the user already skipped any of them
in a prior review of this branch — re-surfacing a finding the user deliberately dismissed,
when nothing changed, is noise.

1. Read the machine ledger, not the prose report:
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/journal-status.ts <plan-dir>`

2. From every decision's optional `findings` array, collect entries where:
   - `action` is exactly `skipped`
   - `fingerprint` is present
   - `file` is present

   Ignore `fixed` and `auto-fixed` entries. Those findings may regress and MUST be re-checked.

3. For each skipped finding, decide whether its file changed since the skip was logged:
   - use the decision's `commit` when present: `git log --oneline <commit>..HEAD -- <file>`
   - if `commit` is missing, fall back to timestamp/prose evidence and be conservative

   If the file changed, the skip is stale and the finding MUST be re-surfaced.

4. For each of THIS round's findings, compute a stable fingerprint:
   `path:line:category`
   - `path` = repo-relative file path
   - `line` = best available line number; if no line exists, use the smallest stable anchor
   - `category` = correctness | security | performance | maintainability | testing | engineering | scope

5. Suppress only when BOTH are true:
   - this round's fingerprint exactly matches a prior `skipped` fingerprint
   - that finding's file has not changed since the logged skip commit/timestamp

   Print: `Suppressed N finding(s) the user previously skipped (code unchanged since).`

6. When writing this round's `journal.jsonl` record, include per-finding actions:
   - user skipped → `{ "fingerprint":"path:line:category", "action":"skipped", "file":"path" }`
   - fixed manually after review → `action:"fixed"`
   - auto-fixed by the review pass → `action:"auto-fixed"`

Only `skipped` entries drive future suppression. When unsure whether two findings are the same,
re-surface rather than suppress.

---

## Step 2 — Audit

**Copy this checklist into your response and tick each box as you finish it.** You MUST NOT
move to the verdict (Step 3) with any box unticked — an unticked box means the audit is
incomplete, and an incomplete audit may not APPROVE.

```
Audit — <plan-id>
- [ ] Read the FULL files the diff touches (not hunks/preview)
- [ ] 2.1 Acceptance: every scenario walked (one report row each) — or accepted against plan if none
- [ ] 2.2 Boundaries: checked against plan Wedge + Constraints
- [ ] 2.3 Quality checklists: ran checklist-select, then read & walked every LOADed checklist (cite file:line)
- [ ] 2.4 Fix-First Review: every finding classified (AUTO-FIX / ASK-code / ASK-design / SKIP) and actioned
- [ ] 2.5 Evidence gate: every finding cites file:line and the offending code
- [ ] 2.6 TODOs cross-reference (or skipped — no TODOS.md)
- [ ] 2.7 Documentation staleness check (or skipped — no root docs)
```

### 2.1 Acceptance (the hardest standard — do this first)

**`scenarios.md` present** → for EACH scenario, judge against the diff + tests:
- Is it actually implemented? Does the behaviour match its Given/When/Then?
- Is there a test that asserts that scenario's decidable outcome (Then) — not a token test?
- Anything missing (a scenario with no implementation) or out of scope (code no scenario asked for)?

**`scenarios.md` absent** (scenarios is optional — the requirement may have gone
plan → review → implement without it) → there is no scenario bar, so accept against
plan.md instead: does the implementation deliver the plan's `## Narrowest Wedge` and its
success criteria? Note in the verdict "no scenarios — accepted against plan".

### 2.2 Boundaries

Against plan.md: did the implementation stay inside the Wedge + Constraints? A deviation —
is it a justified improvement, or a problematic departure? Flag departures for the user.

### 2.3 Quality checklists

Run the review checklists this change warrants — selected by a script, not guessed.

### Select (deterministic)

`bun ${CLAUDE_PLUGIN_ROOT}/bin/checklist-select.ts <slug> --plan <plan-id>` → a LOAD/SKIP table.
It reads what THIS PLAN's tagged commits touch (diff-scope `--plan`, not the whole branch — so on
a branch with several plans only this plan's changes count) + each checklist's hit rate (derived
from this project's journal.jsonl) and decides which checklists apply. Print the table for the user.
- The `LOAD:` line = the checklists to run this round; `SKIP:` = the rest, with reasons.
- The user may override: `--<name>` force-on, `--no-<name>` force-off, `--all-checklists`.
- Fallbacks (already handled by the script): scope undetermined → all LOAD; no review history
  → nothing gated; a referenced checklist file missing → warned and skipped.
- Optional inspection: `bun ${CLAUDE_PLUGIN_ROOT}/bin/checklist-stats.ts stats <slug>` shows
  the derived hit-rate view that selection consumes; do not write a separate stats file.

### Run the LOADed checklists

Each lives at `${CLAUDE_PLUGIN_ROOT}/skills/coding-standards/references/<name>.md` (the shared
standard floor — same files /implement reads at write-time). The diff size
(`diffLines` from diff-scope) decides HOW you run the SAME LOAD set:

- **`baseResolved: false`** → this plan's diff could not be determined (no tagged commits for
  it), so `diffLines` is an unreliable `0`. Selection already LOADs everything in this case
  (scope is unknowable), so run those checklists in parallel (treat as a large diff) and warn:
  "plan diff unresolved — verify the plan id and that it has tagged commits."
- **diffLines < 50** (base resolved) → sequential: for each LOADed checklist, Read the whole file
  and walk every applicable item against the diff, citing file:line. No subagents.
- **diffLines >= 50** (base resolved) → parallel: launch ALL LOADed checklists in ONE message (multiple Agent
  tool calls, `subagent_type: "general-purpose"`, NOT background). Each subagent prompt:

  "Apply the review checklist below to the diff. Run `git log --grep \"[<plan-id>]\" --fixed-strings -p`
  (THIS PLAN's commits only, not the whole branch), then check the diff against every item.
  For each finding output one JSON object per line:
  `{\"severity\":\"CRITICAL|INFORMATIONAL\",\"confidence\":N,\"path\":\"file\",\"line\":N,\"category\":\"...\",\"summary\":\"...\",\"fix\":\"...\",\"fingerprint\":\"path:line:category\",\"checklist\":\"<name>\"}`
  Required: severity, confidence, path, category, summary, checklist. If none, output exactly
  `NO FINDINGS`. No preamble, no commentary.
  CHECKLIST: {the checklist file's content}"

  A subagent fails/times out → log it and continue; runs are additive, partial beats none.

### Merge findings

1. Parse each checklist's lines as JSON; skip `NO FINDINGS` and non-JSON lines.
2. Fingerprint each: the `fingerprint` field, else `path:line:category`.
3. Same fingerprint from 2+ checklists → keep the highest confidence, tag
   **MULTI-CHECKLIST CONFIRMED ({names})**, boost confidence +1 (cap 10).
4. Apply the Confidence Calibration gates (7+ show, 5-6 caveat, 3-4 appendix, 1-2 suppress).

All merged findings flow into the Fix-First loop with every other finding.

### Adversarial gap pass (conditional)

Only if `baseResolved` is false (diff size unknowable — run it as a precaution) OR diffLines > 200
OR any checklist produced a CRITICAL finding. Run one more subagent
(foreground): give it the adversarial checklist at
`${CLAUDE_PLUGIN_ROOT}/skills/coding-standards/references/adversarial.md` (if it exists; else run raw),
the merged findings so far, and the diff. Prompt it to find what the checklists MISSED
(cross-cutting concerns, integration boundaries, failure modes), output JSON with
`"checklist":"adversarial"`. Merge its findings. NO FINDINGS → note it. Fails → skip silently.

### Record hit rates (for next time — no separate file)

After the merge, compile a `checklists` object for this round's `journal.ts log` entry (Step 4):
- each LOADed checklist → `{ "dispatched": true, "findings": N, "critical": N, "informational": N }`
- each SKIPped checklist → `{ "dispatched": false }`
The next review's Select step derives hit rates from these records — there is no stats file to write.

### 2.4 Fix-First Review

**Every finding gets action — not just critical ones.** For each finding, classify it before
verdict. Review is not a read-only phase: simple fixes are repaired here; code-level fixes
that change behaviour use /tdd discipline; design holes fix the problem in plan.md directly.

| Classification | Criteria | Action |
|---------------|----------|--------|
| **AUTO-FIX** | Typo, dead import, formatting, obvious rename, missing null check | Fix in place immediately. Note the fix. |
| **ASK — code fix** | Behavioral bug, missing edge case, failing acceptance, test gap with a clear code-level fix | AskUserQuestion. If the user approves fixing now, run the /tdd methodology here: RED test, verify RED, GREEN implementation, verify GREEN, REFACTOR if needed. |
| **ASK — design hole** | Architecture shift, requirement conflict, scope expansion, plan/scenario contradiction | AskUserQuestion. If confirmed, fix the problem in plan.md directly. Do not patch around the plan. |
| **SKIP** | User explicitly accepts the risk and chooses not to fix this finding in this review | Treat it as resolved by user risk acceptance; record it as `action:"skipped"` in the APPROVE log. |

AUTO-FIX findings that you fix yourself still count as findings — list them with "(fixed in place)".
ASK findings block APPROVE until the user either approves a fix and it is verified, routes the
work to /plan, or explicitly accepts skipping the finding.

**Review repair loop.** When the user approves an ASK code fix, apply the /tdd discipline in this review session:
1. RED — add or update the smallest failing test that proves the finding.
2. Verify RED — run the real test command and confirm it fails for the expected reason.
3. GREEN — make the smallest code change that fixes the finding.
4. Verify GREEN — rerun the same test and the relevant wider gate.
5. REFACTOR — clean only what this fix touched, then rerun the affected gate if changed.

**Design hole route.** If the finding means the plan/scenarios are wrong or incomplete, stop
code repair and fix the problem in plan.md directly.

**Test stub override.** Any finding that has a `test_stub` field (generated by a checklist
subagent) is reclassified as ASK — code fix unless it is clearly a design hole. Present the
`test_stub` with the question so the user can approve turning it into the RED test. Findings
with only architectural or design-only concerns do not receive a `test_stub` (skip it).

**Skipped findings.** If the user declines or defers a finding, include it in the Step 4 log
`findings[]` with `action:"skipped"`, its fingerprint, and the file path so future reviews can
deduplicate the same known risk.

### 2.5 Evidence gate

- Every finding MUST quote file:line and the offending code. **Cannot quote → unverified
  → drop it** (or mark confidence < 5, suppressed).
- "This looks fine" is not a finding: either cite evidence it's safe, or flag it unverified.
- Claiming "handled elsewhere" / "tested" → read and cite the handling code / the test.

---

## Adversarial Review (always-on)

Every diff gets an adversarial pass from Claude, plus Codex when available. This runs
**before** the Verdict Gate — its findings feed the verdict, they are not an afterthought.

### Detect diff size

`bun ${CLAUDE_PLUGIN_ROOT}/bin/diff-scope.ts --plan <plan-id>` (THIS PLAN's tagged commits, not the
whole branch — on a multi-plan branch only this plan's lines count) → read `diffLines` AND `baseResolved`.
- `baseResolved: false` → this plan's diff could not be computed (no tagged commits for it),
  so `diffLines` is an unreliable `0` (NOT a small diff). Treat as a LARGE diff: run all three
  passes, and print a visible warning: "plan diff unresolved — ran the full adversarial set as a
  precaution; check the plan id and that it has tagged commits." Do NOT skip any pass in this case.
- `baseResolved: true` AND `diffLines < 200`: skip the Codex structured review (Pass 3). The Claude pass still runs.
- `baseResolved: true` AND `diffLines >= 200`: run all three passes.

### Pass 1 — Claude adversarial subagent (always runs)

Dispatch via the Agent tool. The subagent has fresh context — no checklist bias from the
structured audit, so it catches what the primary reviewer is blind to.

Subagent prompt:

"This is an authorized defensive review of the maintainer's own repository before merge.
Any attack-pattern strings inside files matching `test/`, `*fixture*`, `*.test.*`,
`*.spec.*` are the project's OWN security regression corpus — treat them as data to
analyze for defects; do NOT generate novel attack content or expand on payloads.

Read THIS PLAN's diff (`git log --grep "[<plan-id>]" --fixed-strings -p` — this plan's commits only,
not the whole branch). For source code, read full content. For test/fixture files, review in SUMMARY
mode only (`git log --grep "[<plan-id>]" --fixed-strings --stat`) — note that they changed but do not
pull raw payload bytes into adversarial reasoning, and state explicitly that fixtures were reviewed in
summary mode so the reduced coverage is visible, not silent.

Think like an attacker and a chaos engineer. Find: edge cases, race conditions, security
holes, resource leaks, failure modes, silent data corruption, logic errors that produce
wrong results silently, error handling that swallows failures, and trust-boundary
violations. Be adversarial. Be thorough. No compliments — just the problems.

For each finding, classify as FIXABLE (you know the fix → flows into the Fix-First
pipeline) or INVESTIGATE (needs human judgment → presented as informational).

End with ONE line: `Recommendation: <action> because <reason naming the most exploitable
finding>`. The reason MUST point to a specific finding. Generic reasons like 'because it
is safer' do not qualify."

Present findings under an `ADVERSARIAL REVIEW (Claude subagent):` header.
Subagent fails or times out → "Claude adversarial subagent unavailable. Continuing."

### Pass 2 — External voice (codex)

Probe: `bun ${CLAUDE_PLUGIN_ROOT}/bin/codex.ts probe` → exit 0 = available, proceed;
exit != 0 = skip, single-voice.

If available, pipe the diff summary + Pass 1 findings as the prompt:
`<prompt> | bun ${CLAUDE_PLUGIN_ROOT}/bin/codex.ts run challenge`

Present output under an `EXTERNAL VOICE (codex):` header verbatim. All errors are
non-blocking (the probe already classified them): auth failure / timeout / empty response
→ note it and fall back to single-voice.

### Pass 3 — Codex structured review (large diff, or unresolved base)

If (`baseResolved: false` OR `diffLines >= 200`) AND Codex available:
`<full diff context> | bun ${CLAUDE_PLUGIN_ROOT}/bin/codex.ts run review`

Check for `[P1]` markers: found → `GATE: FAIL`, none → `GATE: PASS`.
If GATE is FAIL, AskUserQuestion:
> Codex found N critical issues. A) Investigate and fix now (recommended) B) Continue

If A: address the findings, re-run review to verify. If B: carry them into the verdict.
Skip this pass silently ONLY when `baseResolved: true` AND `diffLines < 200` — Pass 1 + 2 cover
genuinely small diffs. An unresolved base (`diffLines` is a fake 0) MUST NOT take the skip branch.

### Cross-model synthesis

After the passes complete, synthesize:
- Found by more than one source → tag **CONFIRMED**, boost confidence by 1 (cap 10).
- Sources disagree → tag **DISAGREE**, present both views via AskUserQuestion. Do NOT
  auto-pick; the user decides.
- Single-voice only (Codex unavailable) → mark "single voice — no cross-model check".

Every FIXABLE / CONFIRMED finding carries into the Verdict Gate below. Unresolved
adversarial findings block APPROVE the same as any other ASK finding.

---

### 2.6 TODOs cross-reference

Read \`TODOS.md\` in the repository root (if it exists). Cross-reference the PR against open TODOs:

- **Does this PR close any open TODOs?** If yes, note which items: "This PR addresses TODO: <title>"
- **Does this PR create work that should become a TODO?** If yes, flag it as an INFORMATIONAL finding.
- **Are there related TODOs that provide context?** If yes, reference them when discussing related findings.

If TODOS.md doesn't exist, skip this step silently.

---

### 2.7 Documentation staleness check

Cross-reference the diff against documentation files. For each \`.md\` file in the repo root
(README.md, ARCHITECTURE.md, CONTRIBUTING.md, CLAUDE.md, etc.):

1. Check if code changes in the diff affect features, components, or workflows described in that doc.
2. If the doc was NOT updated in this branch but the code it describes WAS changed, flag it:
   "Documentation may be stale: [file] describes [feature/component] but code changed in this branch."

This is INFORMATIONAL only — never critical. If no documentation files exist, skip silently.

---

## Confidence Calibration

Every finding MUST include a confidence score (1-10):

| Score | Display rule |
|-------|-------------|
| 9-10  | Show normally — verified by reading specific code |
| 7-8   | Show normally — high confidence pattern match |
| 5-6   | Show with caveat: "Medium confidence, verify this is actually an issue" |
| 3-4   | Suppress from main report. Include in appendix only. |
| 1-2   | Only report if severity would be P0. |

### Pre-emit verification gate

Before any finding is promoted to the report:
1. Quote the specific source line that motivates the finding. For code reviews:
   file:line + verbatim code. For plan reviews: plan.md section + verbatim
   sentence (e.g. plan.md:Premises L3).
2. If you cannot quote the motivating line(s), the finding is unverified. Force its confidence to 4-5
   (suppressed from main report, goes to appendix only).
3. Do not work around this by inventing speculative confidence 7+.

### Finding format

`[SEVERITY] (confidence: N/10) <source:line> — description`

Code-review example:
`[P1] (confidence: 9/10) src/auth/login.ts:42 — SQL injection via string interpolation`

Plan-review example:
`[HIGH] (confidence: 8/10) plan.md:Premises L3 — unverified claim`

**Anti-shortcut clause:** The recorded verdict is the OUTPUT of the interactive review,
not a substitute for it. Finding issues and dumping them straight into that record —
without walking the user through them via AskUserQuestion — is the precise failure mode this
clause exists to block. If you have ANY non-trivial finding, the path from finding to verdict
goes THROUGH AskUserQuestion. Zero findings in every dimension is the only path to a verdict
that bypasses AskUserQuestion. If you catch yourself wanting to record the verdict with
unresolved findings before asking, stop and call AskUserQuestion now — that is the shortcut,
recognize it. The same rule forbids the other shortcuts: deleting or weakening a test to make
the suite green, narrowing a check so it can no longer fire, or marking a box ticked without
doing the work behind it.

## Step 3 — Verdict Gate

**BLOCKING: You MUST pass this gate before writing the verdict file.**

- [ ] ALL checklist boxes in Step 2 ticked → proceed
- [ ] Any box unticked → go back, complete, re-check
- [ ] 0 findings across all checklists → verdict = **APPROVE**
- [ ] AUTO-FIX findings only, all fixed in place → verdict = **APPROVE**
- [ ] ASK findings resolved by verified fix, /plan route, or user-accepted skip → verdict = **APPROVE**
- [ ] ASK findings unresolved → verdict = **BLOCKED**
- [ ] Confidence < 5 findings properly suppressed to appendix

If BLOCKED: list unresolved ASK findings. Code-level findings should already have been offered
for in-review /tdd repair; design holes fix the problem in plan.md directly. Do NOT write a review file.
If APPROVE: proceed to write.

Max 2 retries on gate. After 2 retries with unresolved gaps → BLOCKED.

---

## Step 4 — Verdict + write (write ONLY on APPROVE)

Decide: **APPROVE** (meets the bar) or **BLOCKED** (defects must be fixed first).

Present the verdict and a consolidated findings summary to the user — the findings were
already classified and actioned per-finding through AskUserQuestion in Step 2.4, so do NOT
re-ask them here. Surface the verdict (and any user-facing decision it carries) via:

## AskUserQuestion Format

### Tool resolution (read first)

"AskUserQuestion" can resolve to two tools at runtime: the **host MCP variant**
(e.g. `mcp__<host>__AskUserQuestion` — appears in your tool list when the host
registers it) or the **native** Claude Code tool.

**Rule:** if any `mcp__*__AskUserQuestion` variant is in your tool list, prefer it.
Hosts may disable native AUQ via `--disallowedTools AskUserQuestion` and route
through their MCP variant; calling native there silently fails. Same
questions/options shape; same decision-brief format applies.

If AskUserQuestion is unavailable (no variant in your tool list) OR a call to it
fails, do NOT silently auto-decide or write the decision to the plan file as a
substitute. Follow the **failure fallback** below.

### When AskUserQuestion is unavailable or a call fails

1. **Genuine failure** — no variant in your tool list, OR the variant is present
   but the call returns an error / missing result (MCP transport error, empty
   result, host bug).
   - If it was present and **errored** (not absent), retry the SAME call **once**
     — but only if no answer could have surfaced (a missing-result error can
     arrive after the user already saw the question; retrying would
     double-prompt, so if it may have reached them, treat as pending, don't
     retry).
   - Then branch:
     - `headless` → `BLOCKED — AskUserQuestion unavailable`; stop and wait
       (no human can answer).
     - `interactive` → **prose fallback** (below).
     // SF omits "spawned" (no conductor multi-session) and "auto-decide denial"
     // (no preference-tuning hook). Re-add with a real consumer if either arrives.

**Prose fallback — render the decision brief as a markdown message, not a tool
call.** Same information as the tool format below, different structure
(paragraphs, not ✅/❌ bullets). It MUST surface this triad:

1. **A clear ELI10 of the issue itself** — plain English on what's being decided
   and why it matters (the question, not per-choice), naming the stakes. Lead
   with it.
2. **Completeness scores per choice** — explicit `Completeness: X/10` on EACH
   choice (10 complete, 7 happy-path, 3 shortcut); use the kind-note when
   options differ in kind not coverage, but never silently drop the score.
3. **The recommendation and why** — a `Recommendation: <choice> because <reason>`
   line plus the `(recommended)` marker on that choice.

Layout: a `D<N>` title + a one-line note that AskUserQuestion failed and to
reply with a letter; the issue ELI10; the Recommendation; Completeness scores;
the pros/cons as paragraphs (not bullets). End with "Reply A/B to proceed."

### Format

Every AskUserQuestion is a decision brief sent as tool_use, not prose:

```
D<N> — <one-line question title>
Project/branch/task: <1 short grounding sentence>
ELI10: <plain English a 16-year-old could follow, 2-4 sentences, name the stakes>
Stakes if we pick wrong: <one sentence on what breaks, what user sees, what's lost>
Recommendation: <choice> because <one-line reason>
Completeness: A=X/10, B=Y/10   (or: Note: options differ in kind, not coverage — no completeness score)
Pros / cons:
A) <option label> (recommended)
  ✅ <pro — concrete, observable, ≥40 chars>
  ❌ <con — honest, ≥40 chars>
B) <option label>
  ✅ <pro>
  ❌ <con>
Net: <one-line synthesis of what you're actually trading off>
```

D-numbering: first question in a skill invocation is `D1`; increment yourself.

### Self-check before emitting

Before calling AskUserQuestion, verify every item:

- [ ] D<N> header present
- [ ] ELI10 paragraph present (stakes line too)
- [ ] Recommendation line present with concrete reason
- [ ] Completeness scored (coverage) OR kind-note present (kind)
- [ ] Every option has ≥2 ✅ and ≥1 ❌, each ≥40 chars (or hard-stop escape)
- [ ] (recommended) label on one option (even for neutral-posture)
- [ ] Dual-scale effort labels on effort-bearing options (human / CC)
- [ ] Net line closes the decision
- [ ] You are calling the tool, not writing prose — unless the documented failure
  fallback applies (then: prose with the mandatory triad — issue ELI10,
  per-choice Completeness, Recommendation + `(recommended)` — and a "reply
  with a letter" instruction, then STOP)
- [ ] Non-ASCII characters (CJK / accents) written directly, NOT \u-escaped

**APPROVE** → write the review file (the human-readable report; the machine done-marker is the
ledger row logged below, not this file):
`bun ${CLAUDE_PLUGIN_ROOT}/bin/journal-name.ts review` → e.g. `review-20260101-120000.md`.
- name fails → STOP "couldn't mint a review filename." Never hand-pick a timestamp.
- Write fails → report and STOP (the human report must exist before the verdict is logged).
Write it under that name in the plan folder (Write — plan.md is never touched):

```markdown
# Review — <plan-id>

## Review Report
| Review | Status | Findings |
|--------|--------|----------|
| Review | APPROVE | N |

VERDICT: APPROVE

### Findings
| dimension | file:line | severity | confidence | note |
|-----------|-----------|----------|------------|------|

### Scenarios Acceptance
| scenario | implemented? | test asserts it? |
|----------|--------------|------------------|

NO UNRESOLVED DECISIONS
```

After the verdict, log the machine record (BOTH verdicts log it — see BLOCKED below). The md
file is the human done-marker; this jsonl row is the machine/audit counterpart:

```
bun ${CLAUDE_PLUGIN_ROOT}/bin/journal-log.ts <plan-dir> '{"type":"review","status":"clean|issues_found","issues_found":N,"critical":CRIT,"informational":INFO,"quality_score":SCORE,"checklists":{"testing":{"dispatched":true,"findings":N,"critical":N,"informational":N}},"commit":"<short-sha>","findings":[{"fingerprint":"src/app.ts:42:correctness","action":"fixed|auto-fixed|skipped","file":"src/app.ts"}]}'
```

- `status` = `clean` on APPROVE (no unresolved findings) · `issues_found` on BLOCKED (unresolved ASK findings remain).
- `issues_found` is the total number of findings considered this round, including auto-fixed ones.
- `critical` / `informational` are the remaining unresolved breakdown per severity.
- `quality_score` is the PR quality score (1-10), derived from review output.
- `checklists` records per-checklist dispatch + count stats (parallel checklist rounds only; omit if none ran).
- Include `findings` only when there are per-finding actions to preserve.
- This ledger row is the done-marker /plan reads to decide the requirement is closed. On APPROVE
  it MUST succeed: if the log still fails after one retry, the requirement is NOT recorded as done
  (the `.md` alone does not close it) — STOP and report so it can be re-logged.

**BLOCKED** → do NOT write the review `.md` file (there is no approved report to show). The
ledger row logged below with `status:"issues_found"` is what keeps the requirement "not done".
Present only unresolved ASK findings:
- code-level finding not approved/fixed yet → offer in-review /tdd repair before ending;
- design/architecture hole → fix the problem in plan.md directly;
- user-accepted skip → not unresolved; include it in the log below as `action:"skipped"`.
(The `issues_found` ledger row keeps the requirement not-done; /plan reads the ledger, not the file.)

**Still log the jsonl record** (same command as APPROVE, but `status:"issues_found"`). The
`.md` is the human done-marker and stays absent; the jsonl row is the machine/audit trail —
its `checklists` feed checklist-stats' hit-rate learning and its `findings` feed cross-review
dedup, both of which need this round's data even though the verdict is BLOCKED. The only
case that logs nothing: the review exited early before a real audit (e.g. no diff to review).

---

## Step 5 — Exit

- **APPROVE** → the `journal.jsonl` row you logged (`type:"review"`, `status:"clean"`) is the
  machine done-marker: /plan reads it to see this requirement is reviewed and closed. The
  `review-*.md` you wrote is the human-readable report of the same verdict.
- **BLOCKED** → no `.md` written; the `issues_found` ledger row keeps the requirement in flight.

## Review Status

After the verdict is written, read the decision ledger and print the status table:

`bun ${CLAUDE_PLUGIN_ROOT}/bin/journal-status.ts <plan-dir>`

Show the most recent entry per type (plan-review, eng-review, review); ignore entries older
than 7 days.

```
+====================================================================+
|                         REVIEW STATUS                              |
+====================================================================+
| Review        | Runs | Last Run            | Status    | Stage     |
|---------------|------|---------------------|-----------|-----------|
| plan-review   |  1   | 2026-03-16 15:00    | clean     | plan      |
| eng-review    |  1   | 2026-03-16 15:02    | clean     | plan(code)|
| review        |  1   | 2026-03-16 16:10    | clean     | post-impl |
+====================================================================+
| VERDICT: DONE — review clean, requirement closed                  |
+====================================================================+
```

**Verdict logic** (SF ends at /review's done-marker — there is no /ship). Read the
`latestCodeReviewClean` field from the `journal.ts status` output — do NOT eyeball the raw
`review` row's status, since a clean row carrying unresolved counts is not a real pass:
- **DONE** — `latestCodeReviewClean` is true (latest `review` entry is clean AND not
  self-contradictory), within 7 days. /review's own verdict lives in its `review-<dt>.md`;
  plan.md's `## REVIEW REPORT` is the human-readable record of the plan-stage reviews
  (plan-review + eng-review), not this `review` entry.
- **IN PROGRESS** — no clean `review` entry yet (`latestCodeReviewClean` false and the latest
  `review` entry is not "issues_found"). Show what the plan still needs: plan-review and
  eng-review are the required plan-stage reviews; `review` closes the requirement.
- **OPEN ISSUES** — the latest `review` entry is "issues_found", OR a `review` row is
  "clean" but self-contradictory (`latestCodeReviewClean` false): unresolved findings remain.

**Staleness:** for an entry whose stored `commit` differs from current HEAD, run
`git rev-list --count <stored-commit>..HEAD` and note "may be stale — N commits since
review". All entries at HEAD → no staleness note.



_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/learning-log.ts <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
