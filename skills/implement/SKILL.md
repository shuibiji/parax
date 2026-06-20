---
name: implement
description: |
  Implementation phase. Build one reviewed requirement against its frozen
  plan.md (and its scenarios.md when present): TDD for code, the deliverable
  for non-code. Gated — it needs a passed review, it is not a free-coding command.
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

SF gates work through a fixed-phase pipeline. Each phase has a corresponding
skill and consumes specific artifacts in the plan folder.

`plan → autoplan → scenarios → implement → review`

- **plan** — the only writer of the plan folder + frozen plan.md.
- **autoplan** — dispatches sub-reviews and writes the summary verdict to autoplan.md.
- **scenarios** — writes per-plan behavior scenarios (scenarios.md).
- **implement** — one plan = one branch + commits tagged [<plan-id>].
- **review** — per-plan verdict file (review.md); APPROVE unlocks done.

Gates (phase-gate) enforce artifact presence before each phase. Done stamps
require script-verified evidence, never LLM self-report.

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

1. **Which plan** — `bun ${CLAUDE_PLUGIN_ROOT}/bin/plan.ts current <slug>`
   → the current plan (latest by datetime). Empty = nothing in flight.

2. **What phase** — look at that plan's folder + git:
   - `plan.md` → planned (frozen why-snapshot).
   - an `autoplan-<dt>.md` / `plan-review-<dt>.md` with `VERDICT: PASS` (or PASS_WITH_CONCERNS) → reviewed; /scenarios or /implement ready.
   - `scenarios.md` → behaviour spec written; /implement ready.
   - `[<plan-id>]` commits on the branch (`git log --grep`) → implementation under way.
   - a `review-<dt>.md` file → reviewed and closed (done).
## Project Environment Discovery

Skills run inside the USER'S project — its stack is unknown at build time.
Discover, never assume:

- Read the project's build config (package.json / pyproject.toml / pom.xml /
  build.gradle / Cargo.toml / go.mod / Gemfile / Makefile ...) to find the real
  test / lint / typecheck commands.
- Never guess a runner from habit. Still uncertain after reading → ask the user.
- Prefer what the project already defines (script entries, CI config, Makefile
  targets) over inventing a new command line.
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
<!-- /PREAMBLE -->

Build one reviewed requirement into code (or a deliverable). plan.md is the map
and stays frozen; the requirement's scenarios.md, when present, is the acceptance
standard that drives the work. Progress is the tagged commits on the branch — no
notes file.

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/learnings.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

---

## Step 0 — Pre-flight

1. **Locate the plan.** Plans are folders under the project; the
current one is simply the latest by datetime (no backlog, no status registry).
- Dispatched, or a plan id was given → use it directly.
- Otherwise → `bun ${CLAUDE_PLUGIN_ROOT}/bin/plan.ts current <slug>`
  → prints the latest plan id (empty = none yet).
  - Empty → STOP. "No plan found — run /plan first."
  - Otherwise → use it. State "Working on: <plan-id>".

Whether that plan is at the right phase for THIS step is decided by this
skill's own gate below (not here).

2. **Check the scope.** `bun ${CLAUDE_PLUGIN_ROOT}/bin/diff-scope.ts` → `{stacks, scopes, ...}`.
   - `backend` or `frontend` in scopes → code path (TDD).
   - Otherwise → non-code path (produce the deliverable, no test cycle). `stacks` is project context, not proof this diff changed code.
   - diff-scope errors / empty → default to code path.

3. **Gate the plan doc.** `bun ${CLAUDE_PLUGIN_ROOT}/bin/plan.ts validate <plan.md> <slug>`
   — exit ≠ 0 → BLOCKED, point back to /plan.

4. **Load prior learnings.**
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/learnings.ts search <slug> implement`

---

## Step 1 — Review gate

The plan must have passed review before any code is written — the SAME gate scenarios uses.
The gate reads the project `<branch>-reviews.jsonl` ledger and requires the latest
`plan-review` record for this plan to have `status:"clean"`.
`bun ${CLAUDE_PLUGIN_ROOT}/bin/phase-gate.ts implement <slug> <req>`
- exit 0 → PASS. Proceed.
- exit 1 → not reviewed / not passed. "Run /autoplan (or at least /plan-review) first."
- exit 2 → invalid input or damaged machine ledger; report the reason and stop.

Defensive: if the gate passes but `bun ${CLAUDE_PLUGIN_ROOT}/bin/reviews.ts status <reqDir>`
reports no review, treat it as a corrupt artifact and STOP — never build on a gate that
cannot name its evidence.

---

## Step 2 — Consume the inputs

1. **plan.md** (always, read-only): `## Narrowest Wedge` (which slice to build) ·
   `## Constraints` (red lines) · `## Recommended Approach` · `## Risks & Drawbacks`.

2. **Review findings** (script — no guessing).
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/reviews.ts status <reqDir>`, then read the findings of the
   latest of each review type:
   - an `eng-review-*` file → **What already exists** (reuse it, don't rebuild) ·
     **Failure Modes** (each failing path's rescue) · **Data Flow** (node edge cases) · **Security**.
     - `reviews.ts status` has no eng-review record → eng-review was never run (optional — skip).
     - `reviews.ts status` has an eng-review record but the file is missing/unreadable →
       **STOP** "eng-review ran but its file is corrupt — fix the artifact before implementing."
   - an `autoplan-*` / `plan-review-*` file → scope + premises.
     - `reviews.ts status` has a plan-review record → its file must be readable, or STOP same rule.
   - A review type that never ran (no record in `reviews.ts status`) → skip silently, no block.

3. **scenarios.md** (if present): the BDD examples that drive the build. Absent → classic TDD.

4. **Codebase structure** (code path only; non-code → skip). Before writing code, you MUST
   probe the existing structure — especially on change/refactor work where caller/callee
   relationships determine safe change boundaries.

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

## Step 3 — Branch, detect progress, build

### 3.1 Branch
- Working tree dirty → STOP: "uncommitted changes are present — a previous run may have left
  work part-way. Commit it, or `git restore` to discard, then re-run."
- `git checkout <branch>` (the branch name is the BRANCH segment of the plan id;
  it doesn't exist yet → `git checkout -b <branch>`).

### 3.2 Detect progress (every entry — first run and resume)
The progress record is the tagged commits + the tests, not a state file (nothing extra to keep
in sync). This match is LLM-judged, not script-enforced: SF's scenarios are prose Gherkin with
no runner, so nothing mechanically links a scenario to a test — read and judge, then confirm.
1. `git log --grep "[<plan-id>]" --fixed-strings` → the tagged commits already on this branch.
2. Read those commits' diffs + the existing tests, and judge against scenarios.md which
   scenarios are already covered.
3. Present the finding to the user — never silently skip:
   - All scenarios already covered → "already implemented; nothing to build → run /review." Stop.
   - Some covered → name what is done vs unfinished, "resume from the first unfinished one?" —
     confirm, then build only the unfinished ones.
   - None covered → fresh implementation (the normal first run).

### 3.3 Build
- **Code path, scenarios.md present** — the BDD examples drive; invoke **/tdd** for the
  RED→GREEN→REFACTOR discipline. Per scenario, by its level (set by /bdd when scenarios wrote it):
  - **acceptance-level** (user-facing behaviour) → double loop: translate the scenario's
    Given/When/Then into an acceptance test (RED), then run the inner /tdd loop
    (RED→GREEN→REFACTOR) to drive out the units until the acceptance test is green.
  - **contract-level** (a pure function / parser / gate) → single loop: translate the scenario
    directly into a plain unit test (Gherkin at unit level is overkill), then /tdd.
  - Each scenario built + its verify green → one commit tagged `[<plan-id>]`.
- **Code path, no scenarios.md** — classic single-loop /tdd (RED→GREEN→REFACTOR) with
  triangulation (generalise only on the 2nd example); commit each logical unit, tagged `[<plan-id>]`.
- **Non-code path** (document) — do NOT invoke /tdd; write the deliverable and note, per
  section, which design requirement it satisfies (LLM-judged, not script-verified).
- Both code paths: honour the eng-review reuse / failure-modes / data-flow / security findings,
  and stay inside the plan's Wedge + Constraints. (Codebase structure was already probed in Step 2.4 — use those findings here.)
- **A design-level hole surfaces while building** (the plan itself is wrong, not a coding
  detail) → do NOT force it into code. STOP, tell the user, route back to /plan via supersede.
  plan.md stays frozen.
- Run the requirement's verify commands before each commit (the test command comes from the
  project's build config — /tdd reads it, never guesses). Not green → don't commit. Commit fails → STOP.

**Anti-shortcut clause:** The verdict file is the OUTPUT of the interactive review,
not a substitute for it. Finding issues and dumping them straight into the verdict file —
without walking the user through them via AskUserQuestion — is the precise failure mode this
clause exists to block. If you have ANY non-trivial finding, the path from finding to verdict
goes THROUGH AskUserQuestion. Zero findings in every dimension is the only path to a verdict
that bypasses AskUserQuestion. If you catch yourself wanting to write the verdict with
unresolved findings before asking, stop and call AskUserQuestion now — that is the shortcut,
recognize it. The same rule forbids the other shortcuts: deleting or weakening a test to make
the suite green, narrowing a check so it can no longer fire, or marking a box ticked without
doing the work behind it.

When picking a library / API / version to write against, verify it before relying on it:

**Web-verify the library / API / version chosen while writing the code** (software/mixed only; skipped for document projects).

Run BEFORE the adversarial review so its findings become ammunition for the challenge:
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

## Step 4 — Exit

When every scenario / logical unit is built, all `[<plan-id>]` commits are in, and verify is
fully green, the implementation is complete. The tagged commits on the branch ARE the
record — there is no status file to write. Stopped early → the next /implement run resumes
via the git-log progress detection (Step 3.2). Ready for /review.

## Next Steps (suggest + stop — never auto-invoke)

Before presenting, read the output preference:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/config.ts get explain_level` → `default` | `terse`
(terse = trim the prose to the bare options).

Read the change scope once: `bun ${CLAUDE_PLUGIN_ROOT}/bin/diff-scope.ts`
→ `{stacks, scopes, diffLines, testFw}`. Treat `backend` or `frontend` in
`scopes` as the code path; otherwise use the non-code path. `stacks` is project
context, not proof this diff changed code. Present the matching options via
AskUserQuestion, then STOP and let the user pick. Do NOT run the next skill yourself.

The implementation is committed (one branch, commits tagged [<plan-id>]). Offer:
- 1) /review — code-review this implementation (recommended)
- 2) Next plan — pick the next one to implement
- 3) Pause — leave it; the branch and commits just wait.

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/learnings.ts log <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
