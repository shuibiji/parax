---
name: review
description: |
  Code-review phase, last in the pipeline. Review a requirement's implementation
  against its frozen plan.md and scenarios.md; an APPROVE verdict closes the
  requirement (done). Reviews the implementation, not the plan.
  Use when asked to "review the code", "code review".
allowed-tools:
  - Bash
  - Read
  - Write
  - Edit
  - AskUserQuestion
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

Review one requirement's implementation against the standard it was built to:
its frozen plan.md (the boundaries) and its scenarios.md (the acceptance bar).
The verdict closes the requirement: APPROVE = done; BLOCKED = back to /implement.
Every finding cites `file:line` — "looks fine" is not a finding.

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

From the JSON, keep `status` is `implement` (built, awaiting code review) — others are either not yet built or already done (terminal, hidden), then:
- None → STOP. "No matching requirement at this stage. Run the prior step first."
- Exactly one → use it. State "Working on: <req-id> — <title>".
- Multiple → list them (id · type · title · status) and ask the user
  via AskUserQuestion to pick (reply with number or id).

2. **Classify the project.** `bun ${CLAUDE_PLUGIN_ROOT}/bin/project-type.ts` → `{type, ...}`.
   - `software` / `mixed` → code path.
   - `document` → non-code path (review the deliverable, Step 2-doc).
   - classify errors / no type → default to **mixed** (code path), note it.

3. **Gate: is there an implementation to review?**
   `git log --grep "[<req-id>]" --fixed-strings` (code path) — are there tagged commits?
   - None → STOP. "Nothing implemented yet — run /implement first."
   - Non-code → the deliverable must exist in the requirement folder; absent → STOP, run /implement.

4. **Probe /codegraph** (code path only). Call `/codegraph` (it owns the probe).
   Available → use callers/impact/explore for the audit. Unavailable → degrade to
   Glob + Read + grep, mark degraded findings 🟡. Degradation does NOT block.

---

## Step 1 — Assemble what to review

- **The change**: `git diff` of the `[<req-id>]` commits. You MUST Read the FULL files the
  diff touches — not just the hunks, and not a `head`/preview slice. A defect hides in code
  the hunk doesn't show (e.g. a sibling branch that doesn't handle a newly added enum value).
- **The acceptance bar**: `scenarios.md` (if present — the behaviours it must satisfy).
- **The boundaries**: plan.md `## Narrowest Wedge` + `## Constraints`.
- **Prior findings**: `bun ${CLAUDE_PLUGIN_ROOT}/bin/reviews.ts status <reqDir>` → if an
  eng-review exists, read its latest reuse / failure-mode / security points and confirm they
  were honoured. (eng-review is optional — absent is fine, just nothing extra to confirm.)

---

## Step 2 — Audit (code path)

**Copy this checklist into your response and tick each box as you finish it.** You MUST NOT
move to the verdict (Step 3) with any box unticked — an unticked box means the audit is
incomplete, and an incomplete audit may not APPROVE.

```
Audit — <req-id>
- [ ] Read the FULL files the diff touches (not hunks/preview)
- [ ] 2.1 Acceptance: every scenario walked (one report row each) — or accepted against plan if none
- [ ] 2.2 Boundaries: checked against plan Wedge + Constraints
- [ ] 2.3 Read & walked every applicable references/ checklist:
        [ ] correctness  [ ] performance  [ ] maintainability
        [ ] testing      [ ] engineering  [ ] security (only diff-relevant scenarios)
- [ ] 2.4 Evidence gate: every finding cites file:line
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

### 2.3 Defect & quality checklists (read on demand)

Look at what the diff actually touches, then — for each checklist below — you MUST Read the
file (the Read tool, the whole file) and MUST walk every item in it, citing `file:line` for
any hit. Reading the list from memory does not count: open the file.

- `references/correctness.md` — always
- `references/performance.md` — always
- `references/maintainability.md` — always
- `references/testing.md` — always
- `references/engineering.md` — always
- `references/security.md` — its items each name a scenario (injection / auth / crypto / …);
  walk only the ones the diff touches.

Each file's top says `applies-to`; each item carries its authority (CWE / OWASP / Fowler /
ISTQB / Google). Don't recite items the diff doesn't touch.

### 2.4 Evidence gate (every finding)

- Every finding MUST quote the `file:line` and the offending code. **Can't quote it →
  unverified → drop it** (or mark confidence < 5, suppressed).
- "This looks fine" is not a finding: either cite evidence it's safe, or flag it unverified.
- Claiming "handled elsewhere" / "tested" → read and cite the handling code / the test.

---

## Step 2-doc — Audit (non-code path)

**Copy this checklist into your response and tick each box.** You MUST NOT move to the
verdict with any box unticked.

```
Doc audit — <req-id>
- [ ] Completeness   - [ ] Consistency   - [ ] Clarity   - [ ] Acceptance
```

Review the deliverable against plan.md (no code, no scenarios). Check, citing `section`:
- **Completeness** — no TODO / TBD / placeholder / unfinished section.
- **Consistency** — no internal contradiction.
- **Clarity** — nothing ambiguous enough that a downstream reader builds the wrong thing.
- **Acceptance** — each plan goal is met and traceable in the deliverable.

---

## Step 3 — Verdict + write (write ONLY on APPROVE)

**Gate:** every box in the Step 2 (or Step 2-doc) audit checklist MUST be ticked first. An
unticked box = the audit is incomplete → you may not decide the verdict yet; finish it.

Decide: **APPROVE** (meets the bar) or **BLOCKED** (defects must be fixed first).

- Mechanical issues (typo, dead import, obvious rename) → fix in place, note it.
- Behavioural / design issues → report, do NOT silently fix.

Present findings to the user via AskUserQuestion.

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

**APPROVE** → write the review file (its existence ON DISK is what marks the requirement done):
`bun ${CLAUDE_PLUGIN_ROOT}/bin/reviews.ts name review` → e.g. `review-20260101-120000.md`.
- name fails → STOP "couldn't mint a review filename." Never hand-pick a timestamp.
- Write fails → report and STOP (no file = not done).
Write it under that name in the requirement folder (Write — plan.md is never touched):

```markdown
# Review — <req-id>

## Review Report
| Review | Status | Findings |
|--------|--------|----------|
| Review | APPROVE | N |

Verdict: APPROVE

### Findings
| dimension | file:line | severity | confidence | note |
|-----------|-----------|----------|------------|------|

### Scenarios Acceptance
| scenario | implemented? | test asserts it? |
|----------|--------------|------------------|

NO UNRESOLVED DECISIONS
```

**BLOCKED** → do NOT write a review file. Present the blocking findings and route back to
/implement to fix, then re-run /review. (No file written = requirement stays at its prior
status, not done.)

---

## Step 4 — Register + exit

- **APPROVE** (file written) → `bun ${CLAUDE_PLUGIN_ROOT}/bin/manifest.ts set <slug> <req> done`.
  - set fails → not fatal: the review-*.md file is the source of truth; the next
    `manifest.ts list` self-heals (deriveStatus maps a review-*.md file → `done`).
- **BLOCKED** → nothing to set; the requirement is still in flight.



_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/learnings.ts log <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
