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
and reuse it for every per-project store path: learnings + requirement folders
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
skill and consumes specific artifacts in the requirement folder.

`plan → autoplan → scenarios → implement → review`

- **plan** — the only writer of the requirement folder + frozen plan.md.
- **autoplan** — dispatches sub-reviews and writes the summary verdict to autoplan.md.
- **scenarios** — writes per-requirement behavior scenarios (scenarios.md).
- **implement** — one requirement = one branch + commits tagged [<req-id>].
- **review** — per-requirement verdict file (review.md); APPROVE unlocks done.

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

- Accept → append the output of
  `bun ${CLAUDE_PLUGIN_ROOT}/bin/routing-block.ts` to `./CLAUDE.md`
  (optionally git add + commit).
- Decline → `touch ~/.strictest-father/projects/{slug}/routing-declined`.

Skip silently if already present or declined.
## Context Recovery

On resume or after compaction, restore work state in two layers:

1. **Position** — list requirement folders at
   `~/.strictest-father/projects/<slug>/` to find the active requirement.
   Each folder holds a plan.md when plan completed; an autoplan.md when
   review passed; a scenarios.md when the spec is written.

2. **Content** — for the active requirement, read the artifact chain:
   `plan.md` (frozen why-snapshot) → `autoplan.md` (review verdict +
   summary) → `scenarios.md` (behavior spec). Each artifact knows exactly
   one thing; there are no duplicate facts and no tombstone files.

Phase probe: `autoplan.md` with `Verdict: PASS` or `PASS_WITH_CONCERNS`
→ /scenarios ready. `scenarios.md` present → /implement ready. A
`review-<dt>.md` file present → the requirement is already done (closed).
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

1. **Locate the requirement.** Requirements pile up (plan runs many times), so
pin down which one this run is for. The list comes from the requirement manifest
(each entry: id · type · branch · title · status); completed/superseded ones are
already hidden by default.
- Dispatched (review called by /autoplan) or a requirement id was given → use it directly.
  If that id's status is terminal (`superseded` / `dropped`), warn
  "this requirement is <status> — proceed anyway?" and confirm before continuing.
- A keyword was given (title / branch / id fragment) →
  `bun ${CLAUDE_PLUGIN_ROOT}/bin/manifest.ts list <slug> <keyword>` → JSON.
- Nothing given →
  `bun ${CLAUDE_PLUGIN_ROOT}/bin/manifest.ts list <slug>` → JSON (all active requirements).

A non-zero exit from `list` is a real environment error, NOT "empty": the command
self-heals an empty/stale manifest and skips corrupt lines internally, so a non-zero
exit means something is genuinely wrong → STOP "Can't read the requirement manifest —
verify the project." Never treat it as "no requirements" (that wrongly routes to /plan).

From the JSON, keep `status` is one of `plan-review` / `eng-review` / `autoplan` / `scenarios` (reviewed but not yet implemented) — exclude `plan` (unreviewed); `implement` / `review` (already built) stay off the default list and are reachable only by naming the id to resume or redo, then:
- None → STOP. "No matching requirement at this stage. Run the prior step first."
- Exactly one → use it. State "Working on: <req-id> — <title>".
- Multiple → list them (id · type · title · status) and ask the user
  via AskUserQuestion to pick (reply with number or id).

2. **Classify the project.** `bun ${CLAUDE_PLUGIN_ROOT}/bin/project-type.ts` → `{type, ...}`.
   - `software` / `mixed` → code path (TDD).
   - `document` → non-code path (produce the deliverable, no test cycle).
   - classify errors / returns no type → default to **mixed** (code path),
     note "classification failed, treating as mixed."

3. **Gate the plan doc.** `bun ${CLAUDE_PLUGIN_ROOT}/bin/plan.ts validate <plan.md> <slug>`
   — exit ≠ 0 → BLOCKED, point back to /plan.

4. **Load prior learnings.**
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/learnings.ts search <slug> implement`

---

## Step 1 — Review gate

The plan must have passed review before any code is written — the SAME gate scenarios uses.
`bun ${CLAUDE_PLUGIN_ROOT}/bin/phase-gate.ts implement <slug> <req>`
- exit 0 → PASS (autoplan, or at least plan-review, is PASS / PASS_WITH_CONCERNS). Proceed.
- exit 1 → not reviewed / not passed. "Run /autoplan (or at least /plan-review) first."
- exit 2 → a review file exists but is missing its Verdict line (broken artifact — fix it).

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
   - an `autoplan-*` / `plan-review-*` file → scope + premises.
   - A review file won't read → skip it, note "review unreadable, degraded", do not block.

3. **scenarios.md** (if present): the BDD examples that drive the build. Absent → classic TDD.

---

## Step 3 — Branch, detect progress, build

### 3.1 Branch
- Working tree dirty → STOP: "uncommitted changes are present — a previous run may have left
  work part-way. Commit it, or `git restore` to discard, then re-run."
- `git checkout <branch>` (the branch is named on the requirement / its manifest entry;
  it doesn't exist yet → `git checkout -b <branch>`).

### 3.2 Detect progress (every entry — first run and resume)
The progress record is the tagged commits + the tests, not a state file (nothing extra to keep
in sync). This match is LLM-judged, not script-enforced: SF's scenarios are prose Gherkin with
no runner, so nothing mechanically links a scenario to a test — read and judge, then confirm.
1. `git log --grep "[<req-id>]" --fixed-strings` → the tagged commits already on this branch.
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
  - Each scenario built + its verify green → one commit tagged `[<req-id>]`.
- **Code path, no scenarios.md** — classic single-loop /tdd (RED→GREEN→REFACTOR) with
  triangulation (generalise only on the 2nd example); commit each logical unit, tagged `[<req-id>]`.
- **Non-code path** (document) — do NOT invoke /tdd; write the deliverable and note, per
  section, which design requirement it satisfies (LLM-judged, not script-verified).
- Both code paths: honour the eng-review reuse / failure-modes / data-flow / security findings,
  and stay inside the plan's Wedge + Constraints. Use /codegraph for existing structure on
  change/refactor work (degrade to Read/grep when unavailable).
- **A design-level hole surfaces while building** (the plan itself is wrong, not a coding
  detail) → do NOT force it into code. STOP, tell the user, route back to /plan via supersede.
  plan.md stays frozen.
- Run the requirement's verify commands before each commit (the test command comes from the
  project's build config — /tdd reads it, never guesses). Not green → don't commit. Commit fails → STOP.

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

## Step 4 — Register + exit

When every scenario / logical unit is built, all `[<req-id>]` commits are in, and verify is
fully green:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/manifest.ts set <slug> <req> implement`
- set fails → not fatal, but note: implement leaves no artifact file, so `manifest.ts list`
  CANNOT self-heal this status by scanning the folder (it lives only in the manifest log).
- Stopped before finishing → do NOT set; the status stays at `scenarios`, so the requirement
  is still listed as "to implement" and the next run resumes (Step 3.2).

## Next Steps (suggest + stop — never auto-invoke)

Before presenting, read the output preference:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/config.ts get explain_level` → `default` | `terse`
(terse = trim the prose to the bare options).

Read the project type once: `bun ${CLAUDE_PLUGIN_ROOT}/bin/project-type.ts`
→ `{type: software|document|mixed, ...}`. Present the matching options via
AskUserQuestion, then STOP and let the user pick. Do NOT run the next skill yourself.

The implementation is committed (one branch, commits tagged [<req-id>]). Offer:
- 1) /review — code-review this implementation (recommended)
- 2) Next requirement — pick the next one to implement
- 3) Pause — leave it; the branch and commits just wait.

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/learnings.ts log <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
