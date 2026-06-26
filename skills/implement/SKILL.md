---
name: implement
description: |
  Implementation phase. Build one reviewed requirement against its
  plan.md (and its scenarios.md when present), using TDD. Consumes the
  upstream review substance from the plan.md body sections (\`## Implementation
  Contract\`, \`## Failure Modes\`, \`## Implementation Tasks\`) plus the journal
  gate — it builds a planned, reviewed requirement, not free-form code from a bare prompt.
  Use when asked to "implement", "build it", "write the code".
allowed-tools:
  - Bash
  - Read
  - Write
  - Edit
  - Agent
triggers:
  - implement
  - build it
  - 编码 / 实现
preamble-tier: 3
metadata:
  sf-type: pipeline
  sf-module: implement
  version: "2.0.0"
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

Build one reviewed requirement into code (or a deliverable). plan.md is the map
and can be edited by reviews; the requirement's scenarios.md, when present, is the acceptance
standard that drives the work. Progress is the tagged commits on the branch — no
notes file.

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

2. **Gate the plan doc.** `Read plan.md, verify all 12 required ## sections are present and non-empty
   — exit 0 → proceed. exit 1 → BLOCKED (plan.md structure broken). exit 2 → BLOCKED (plan.md missing/unreadable).

3. **Load prior learnings.**
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/learning-search.ts <slug> implement`

---

## Step 1 — Consume the inputs

1. **plan.md** (always, read-only): `## Narrowest Wedge` (which slice to build) ·
   `## Constraints` (red lines) · `## Recommended Approach` · `## Risks & Drawbacks`.

2. **Review gate + findings** (script — no guessing).
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/journal-status.ts <plan-dir>`.
   - **`malformedLines` FIRST** (ledger integrity): `malformedLines > 0` → BLOCK.
     "The decision ledger has N malformed line(s) — it cannot be trusted to gate
     this build (a skipped line may be the review that would have blocked you).
     Inspect `<plan-dir>/journal.jsonl`, fix or remove the bad line(s), then re-run."
     A corrupt ledger reads as fewer records than were written, so a stale clean
     row can silently outrank a newer blocking one — do NOT proceed on it.
   - **`reviewState`** and **`hasCleanEngReview`** (computed in the ledger):
     - `reviewState: "clean"` AND `hasCleanEngReview: true` → proceed.
     - Either false → BLOCK:
       "Plan has not passed eng-review. Run /eng-review first."
       `reviewState: "clean"` alone is NOT sufficient — the script now also
       reports `hasCleanEngReview` which checks that a clean eng-review
       record actually exists. A plan-review-only pass will show
       `reviewState: "clean"` but `hasCleanEngReview: false` → BLOCKED.
     implement writes real code — it does NOT proceed on an unresolved or
     unreviewed plan.
   - **Stale-plan check** (the eng-review must cover the CURRENT plan, not an old one):
     compare the plan's substance fingerprint now against what eng-review recorded.
     - `now=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/plan.ts substance-hash <plan-dir>/plan.md)`
     - Take `engReviewSubstanceHash` from the status JSON above.
     - `engReviewSubstanceHash` is non-null AND `now` != `engReviewSubstanceHash` → BLOCK:
       "The plan's substance changed after its last clean eng-review (fingerprint
       <engReviewSubstanceHash> → <now>) — the review no longer covers this plan. Run
       /eng-review (or /autoplan) to re-review, then re-run implement."
     - `engReviewSubstanceHash` is null (an older review logged before stale-detection
       existed) → skip this check, and say so: "eng-review predates stale-plan
       detection — proceeding without it; re-run /eng-review to enable it."
     - Match → the reviewed plan is the current plan; proceed.
     (REVIEW REPORT edits don't change the fingerprint — only plan substance does,
     so a normal review-then-build flow passes.)
   - **Read substance from plan body**, not from the thin REPORT table:
     - `## Implementation Contract` → inputs/outputs, error returns, data shape to code against
     - `## Failure Modes` → each failing path's rescue action + test coverage
     - `## Implementation Tasks` → what to build, in priority order
     - `## Narrowest Wedge` + `## Constraints` → build boundary

3. **scenarios.md** (if present): the BDD examples that drive the build. Absent → classic TDD.

4. **Codebase structure.** Before writing code, you MUST probe the existing structure —
   especially on change/refactor work where caller/callee relationships determine safe
   change boundaries.

   ## Codegraph Probe Rules

Every fact must come from codegraph or Read, or be marked "unverified". Do not fabricate.

### Availability

Call /codegraph (external adapter). It owns the availability probe; the caller degrades:
- Available → use all codegraph structured data
- Unavailable → codegraph outputs "unavailable", degrade to Glob + Read + grep
- Do NOT re-run codegraph's own probe (but do execute the fallback below)

### Degrade path

| Priority | Tool | Degrade |
|----------|------|---------|
| Module structure | codegraph files | Glob top-level dirs + build files |
| Related code | codegraph explore | Grep keywords + Read key files |
| Caller relationships | codegraph callers | grep class/method name across project |
| Deep read (fix) | codegraph explore full chain | Read file by file, grep calls |
| Deep read (refactor) | codegraph callers/impact/explore | grep every public method; Read core files |

### Marking

- codegraph source → mark "[source: codegraph]"
- Degraded source → mark "[source: Glob/Read, non-indexed]" or "🟡 callers from grep, may miss some"
- Neither available → mark "🟡 not obtained"

   - Available → use codegraph callers/callees/impact/explore for files the plan touches.
   - Unavailable → degrade to Glob + Read + grep. Findings from degraded sources → mark 🟡.
   - Degradation does NOT block — it just means less precision in code exploration.

---

## Step 2 — Branch, detect progress, build

### 2.1 Branch
- Working tree dirty → STOP: "uncommitted changes are present — a previous run may have left
  work part-way. Commit it, or `git restore` to discard, then re-run."
- Build on the branch you are already on — implement does NOT create or switch branches.
  Sanity check: compare the BRANCH segment of the
  plan id against the current branch, BOTH sanitized through the same function so the
  comparison is exact:
  `current=$(git branch --show-current)`
  `current_safe=$(bun -e "const {sanitizeBranch}=require('${CLAUDE_PLUGIN_ROOT}/lib/project-paths.ts');process.stdout.write(sanitizeBranch(process.argv[1]||''))" "$current")`
  Mismatch → soft warn ("you picked the plan for branch key <X> but you are on
  <Y> — switch, or confirm you mean to build here"), then proceed only on the user's
  nod.

### 2.2 Detect progress (every entry — first run and resume)
The progress record is the tagged commits + the tests, not a state file (nothing extra to keep
in sync). This match is LLM-judged, not script-enforced: SF's scenarios are prose Gherkin with
no runner, so nothing mechanically links a scenario to a test — read and judge, then confirm.
1. `git log --grep "[<plan-id>]" --fixed-strings` → the tagged commits already on this branch.
2. Read those commits' diffs + the existing tests, and judge against scenarios.md which
   scenarios are already covered.
3. **Produce a structured coverage report** — one row per scenario:
   | Scenario | Test file:line | Evidence | Coverage | Confidence |
   |----------|---------------|----------|----------|------------|
   | S1: ... | path/to/test.ts:42 | test asserts the expected behaviour | covered | high |
   | S2: ... | — (no test found) | — | uncovered | — |
   Every scenario MUST have a row. Omit nothing. The table makes LLM judgment
   explicit and auditable — /review and the user can spot-check any row.
   ⚠️ **These are LLM coverage judgments, not mechanical proof.** When evidence is
   partial or confidence is low, treat the scenario as uncovered unless the user
   confirms otherwise.
4. Present the finding to the user — never silently skip:
   - All scenarios covered (all rows covered or confirmed by user) → "already
     implemented; nothing to build → run /review." Stop.
   - Some covered → name what is done vs unfinished, "resume from the first
     unfinished one?" — confirm, then build only the unfinished ones.
   - None covered → fresh implementation (the normal first run).

### 2.3 Build

**Load the coding standards FIRST — before writing any code.** These are the same
shared-floor rules /review audits against later (one source of truth, read at
write-time and review-time), so building to them means the review finds less.
1. **Universal floor (always):** Read
   `${CLAUDE_PLUGIN_ROOT}/skills/coding-standards/references/checklist.md` — the
   write-time rules (build only what's specified, plan the routine, handle every
   failure path, verify before claiming done).
2. **Domain rules (what this plan touches):** feed the plan's file list (from
   `## Implementation Tasks` Files fields + `## Narrowest Wedge`) to
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/checklist-select.ts <slug> --from-files <file>...`.
   Read each `coding-standards/references/<name>.md` it returns LOAD for (e.g.
   touches the DB → `data-migration.md`; touches auth/backend → `security.md`).
   Selector unavailable or no file list → read ALL domain checklists (correctness,
   engineering, maintainability, testing, security, performance, data-migration) as
   the safe default — better to over-read than miss a security/migration rule the
   plan needed — and say so.

Then build:
- **scenarios.md present** — the BDD examples drive; invoke **/tdd** for the
  RED→GREEN→REFACTOR discipline. Per scenario, judge its level (contract vs acceptance) using
  /bdd's abstraction rules — scenarios.md carries no stored level, so infer it from the scenario:
  - **acceptance-level** (user-facing behaviour) → double loop: translate the scenario's
    Given/When/Then into an acceptance test (RED), then run the inner /tdd loop
    (RED→GREEN→REFACTOR) to drive out the units until the acceptance test is green.
  - **contract-level** (a pure function / parser / gate) → single loop: translate the scenario
    directly into a plain unit test (Gherkin at unit level is overkill), then /tdd.
  - Each scenario built + its verify green → one commit tagged `[<plan-id>]`.
- **no scenarios.md** — classic single-loop /tdd (RED→GREEN→REFACTOR) with
  triangulation (generalise only on the 2nd example); commit each logical unit, tagged `[<plan-id>]`.
- Honour the eng-review reuse / failure-modes / data-flow / security findings,
  and stay inside the plan's Wedge + Constraints. (Codebase structure was already probed in Step 1.4 — use those findings here.)
- **A design-level hole surfaces while building** (the plan itself is wrong, not a coding
  detail) → do NOT force it into code. STOP and tell the user.
  - Fix the problem in plan.md directly.
  - After editing: `Read plan.md, verify all 12 required ## sections are present and non-empty
    must pass. If not → fix and re-validate.
  - **The old eng-review verdict is now stale** — plan content changed. Hard STOP:
    "Plan content changed — the old eng-review no longer covers this plan.
    Run /autoplan or /eng-review to re-review before continuing implement."
  - Do NOT continue building until eng-review passes again on the revised plan.
  plan.md can be edited by reviews throughout.
- Run the requirement's verify commands before each commit (the test command comes from the
  project's build config — /tdd reads it, never guesses). Not green → don't commit. Commit fails → STOP.

**Anti-shortcut clause for implementation:** Don't delete or weaken a test
to make the suite green. Don't skip verify before committing. Don't claim a
scenario is covered without reading the test that proves it. Don't mark work
as done without running the real test command and seeing the green output.
Each of these is a shortcut — recognize it, and stop.

When picking a library / API / version to write against, verify it before relying on it:

**Web-verify the library / API / version chosen while writing the code** (software/mixed only; skipped for document projects).

Run BEFORE the second-opinion step (Outside Voice / Adversarial Review) so its
findings become ammunition for the challenge:
1. Privacy gate (ask first): "Search with generalized terms only — no project name, no
   internal identifiers?" Decline → skip, mark 🟡 "web-verify skipped — privacy".
2. One targeted search (native WebSearch), at most one: "<library> <version> current best practice" / "<API> deprecated breaking change".
   The question to answer: Is this library/API current and non-deprecated? Right version & signature? A now-standard alternative? When a result raises doubt, surface it and ask the user before relying on it.
3. Found precedent / counter-evidence → record it as a finding WITH its source URL.
4. Found NOTHING → that is itself a signal: mark 🟡 "no precedent found — possibly novel
   or niche; flag for the user to confirm it is intended, not a guess".
5. Search fails / WebSearch unavailable / internal-only system with no public prior art →
   degrade, mark 🟡 "web-verify unavailable", do NOT block.

---

## Step 3 — Exit

When every scenario / logical unit is built, all `[<plan-id>]` commits are in, and verify is
fully green, the implementation is complete. The tagged commits on the branch ARE the
record — there is no status file to write. Stopped early → the next /implement run resumes
via the git-log progress detection (Step 2.2). Ready for /review.

## Next Steps (suggest + stop — never auto-invoke)

Before presenting, read the output preference:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/config-get.ts explain_level` → `default` | `terse`
(terse = trim the prose to the bare options).

Present the matching options via AskUserQuestion, then STOP and let the user pick.
Do NOT run the next skill yourself.

The implementation is committed (one branch, commits tagged [<plan-id>]). Offer:
- 1) /review — code-review this implementation (recommended)
- 2) Next plan — pick the next one to implement
- 3) Pause — leave it; the branch and commits just wait.

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/learning-log.ts <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
