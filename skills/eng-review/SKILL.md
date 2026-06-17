---
name: eng-review
description: |
  Technical sub-review of a code-bearing design: architecture, existing-code
  reuse, failure modes, verification, performance, security. Runs only when
  the code signal is true (autoplan code-detect). Writes eng-review.md to the requirement
  folder — its own verdict file that autoplan reads to build the summary report.
  Use when asked to "tech review the plan", "review architecture".
allowed-tools:
  - Bash
  - Read
  - Write
  - AskUserQuestion
triggers:
  - tech review
  - review architecture
  - 技术评审
preamble-tier: 3
metadata:
  sf-type: pipeline
  sf-module: eng-review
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

Technical review of a code-bearing design and write eng-review.md — a verdict
file following gstack's report format. Every finding must cite a specific
sentence from the plan doc AND, where code facts are involved, a specific
file:line from the codebase. The file is the authority; autoplan reads it to
build the summary table.

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/learnings.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

---

## Step 0 — Pre-flight (every run)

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

From the JSON, keep anything in the list (all of them have a plan and are ready to review), then:
- None → STOP. "No matching requirement at this stage. Run the prior step first."
- Exactly one → use it. State "Working on: <req-id> — <title>".
- Multiple → list them (id · type · title · status) and ask the user
  via AskUserQuestion to pick (reply with number or id).

2. **Gate the plan doc.**
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/plan.ts validate <plan.md> <slug>`
   - exit 0 → proceed.
   - exit ≠ 0 → BLOCKED. Stop.

3. **Classify the project.** `bun ${CLAUDE_PLUGIN_ROOT}/bin/project-type.ts` → `{type, ...}`.
   eng-review is for software/mixed; `type=document` → there is no engineering to review,
   stop and tell the user this requirement does not need an eng-review.
   - classify errors / returns no type → default to **mixed** and proceed (eng-review only
     runs when code is in play; over-reviewing is harmless), note "classification failed,
     treating as mixed."

4. **Probe /codegraph** (software/mixed only).
   Call `/codegraph` (external adapter — it owns the availability probe).
   - Available → use codegraph callers/callees/impact/explore for architecture
     and existing-code dimensions.
   - Unavailable → degrade to Glob + Read + grep. Mark findings from degraded
     sources with 🟡 "source: grep, may miss dynamic dispatch."
   - Degradation does NOT block the review.

5. **Read the plan doc** in full, and scan the relevant codebase areas.

6. **Load prior learnings.**
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/learnings.ts search <slug> eng-review`

---

## Eight dimensions

**Anti-skip rule: every dimension must be addressed. If a dimension has zero
findings, say "No findings" and move on — but you must evaluate it. Never
condense or skip a dimension regardless of plan type.**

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

For each dimension below, read the plan doc AND the relevant code. Every
finding must quote the plan doc sentence AND, where applicable, the code
file:line. Present findings via AskUserQuestion using the format above.

| # | Dimension | What to check |
|---|-----------|---------------|
| ① | Architecture | Component boundaries, coupling, dependency graph. Is anything becoming a single point of failure? Use codegraph callers/impact for hard facts. |
| ② | Code quality | Does new code fit existing patterns? Rebuilding something that exists? Naming / module structure / responsibility — right place? → Produce a **What already exists** list. Quote code file:line for every finding. |
| ③ | Failure modes | **Fill this table for every new code path that can fail.** Empty table = problem. |
| ④ | Verification | For each success criterion: what command proves it works? The command must come from the project's build config (package.json / Makefile / go.mod / …) — never invented from memory. |
| ⑤ | Performance | N+1 queries, memory upper bounds, missing cache opportunities, hot paths. |
| ⑥ | Security | Auth model, data access boundaries, exposed API surfaces — are the doors locked? (OWASP Top 10 / CWE Top 25 for script-type projects: command injection, path traversal, temp-file races.) |
| ⑦ | Data flow | Trace data through every new component chain. Draw an ASCII flow diagram: each node has shadow paths (nil? invalid? timeout? conflict?). Fill the interaction edge-case table. |
| ⑧ | Observability | For every new code path: structured log at entry/exit/branches? Metric telling you it works / it's broken? Trace ID propagated? Alert configured? Can you reconstruct what happened from logs alone 3 weeks post-ship? |

### Finding format

Every finding: **dimension** / **design doc quote** / **code file:line**
(if applicable) / **severity** / **confidence** (1-10).

- Confidence < 5 → suppress.
- Every dimension must produce at least "No findings".

### Failure modes table (③ — mandatory, fill for every new code path)

Every row MUST be filled. Any row with RESCUED=N + TEST=N + USER SEES=Silent
→ **CRITICAL GAP** in the Findings table (severity forced HIGH).

```
| CODE PATH | WHAT CAN GO WRONG | EXCEPTION CLASS | RESCUED? | RESCUE ACTION | USER SEES | TEST? |
|-----------|-------------------|-----------------|----------|---------------|-----------|-------|
```

### Data flow diagram + edge cases (⑦ — mandatory)

ASCII flow diagram showing data through every new component chain. Each node
annotated with its shadow paths:

```
INPUT → VALIDATE → TRANSFORM → PERSIST → OUTPUT
  │        │          │          │         │
[nil?]  [invalid?]  [exc?]   [conflict?] [stale?]
[empty?] [too long?] [timeout?] [dup key?] [partial?]
```

Edge-case table:

```
| INTERACTION          | EDGE CASE              | HANDLED? | HOW? |
|----------------------|------------------------|----------|------|
```

### Mandatory outputs (regardless of findings)

- **NOT in scope**: work considered and explicitly deferred, with one-line rationale per item.
- **What already exists**: existing code/flows that already partially solve sub-problems.

---

## Step 6.5 — Web-verify (external evidence)

**Web-verify the libraries / patterns / architecture chosen** (software/mixed only; skipped for document projects).

Run BEFORE the adversarial review so its findings become ammunition for the challenge:
1. Privacy gate (ask first): "Search with generalized terms only — no project name, no
   internal identifiers?" Decline → skip, mark 🟡 "web-verify skipped — privacy".
2. One targeted search (native WebSearch), at most one: "<library> known CVE / deprecated" / "<pattern> anti-pattern".
   The question to answer: Does the chosen stack have known security issues, deprecations, or well-documented anti-patterns? Is there a current better-supported option?
3. Found precedent / counter-evidence → record it as a finding WITH its source URL.
4. Found NOTHING → that is itself a signal: mark 🟡 "no precedent found — possibly novel
   or niche; flag for the user to confirm it is intended, not a guess".
5. Search fails / WebSearch unavailable / internal-only system with no public prior art →
   degrade, mark 🟡 "web-verify unavailable", do NOT block.

Fold any finding (known CVE, deprecation, anti-pattern, better-supported option) into the
relevant dimension before writing the verdict.

---

## Step 7 — Write the eng-review file

Get the filename: `bun ${CLAUDE_PLUGIN_ROOT}/bin/reviews.ts name eng-review`
→ e.g. `eng-review-20260101-120000.md`.
- name fails → STOP "couldn't mint a review filename." Never hand-pick a timestamp —
  a guessed/duplicate stamp breaks "latest timestamp wins" for every downstream reader.
- Write fails (perm/disk) → report it and STOP. Do NOT run the status register (Step 7.1):
  with no artifact on disk you must not claim eng-review ran.

Write your verdict file under THAT name in the requirement folder (Write — a fresh file;
plan.md is never touched).
Re-reviews ADD a new timestamped file, never overwrite — consumers read the latest.
The `Verdict:` line MUST be top-anchored.
`NO UNRESOLVED DECISIONS` MUST be the final non-whitespace line.

```markdown
# Eng Review — <req-id>

## Review Report
| Review | Status | Findings |
|--------|--------|----------|
| Eng Review | PASS | N |
| Eng Review | FAIL | N |

Verdict: PASS | FAIL

### Findings
| 维度 | plan.md 原句 / 代码位置 | 严重度 | 处置 |
|------|---------------------------|--------|------|

### Failure Modes
| CODE PATH | WHAT CAN GO WRONG | EXCEPTION CLASS | RESCUED? | RESCUE ACTION | USER SEES | TEST? |
|-----------|-------------------|-----------------|----------|---------------|-----------|-------|

### Data Flow
(ASCII flow diagram)
(Edge-case table)

### NOT in scope
- ...

### What already exists
- ...

NO UNRESOLVED DECISIONS
```

The review Report table has exactly ONE row (this review). The Verdict line is
top-anchored. `NO UNRESOLVED DECISIONS` is the file's very last line.

### 7.1 Register the status (standalone only)

After the file is on disk, record the phase — but ONLY when you ran standalone:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/manifest.ts set <slug> <req> eng-review`

- **Dispatched by /autoplan → SKIP this.** autoplan writes the single `autoplan` status
  when the whole review batch finishes. (Set it by mistake? No harm — autoplan's later
  set has a newer timestamp and wins.)
- **set fails → not fatal.** eng-review-*.md is the source of truth; the next
  `manifest.ts list` self-heals (its built-in reindex rebuilds the row via deriveStatus,
  which maps the eng-review-*.md file → `eng-review`).
- **Re-review of an advanced requirement** (status was e.g. `scenarios`) → set APPENDS an
  `eng-review` row; latest timestamp wins, so the status correctly falls back to eng-review.

---

## Completion

- Findings presented to user via AUQ → verdict assigned → the eng-review file written.
- Dispatched by /autoplan: just return; autoplan reads the latest eng-review file.

## Next Steps (suggest + stop — never auto-invoke)

Before presenting, read the output preference:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/config.ts get explain_level` → `default` | `terse`
(terse = trim the prose to the bare options).

Read the project type once: `bun ${CLAUDE_PLUGIN_ROOT}/bin/project-type.ts`
→ `{type: software|document|mixed, ...}`. Present the matching options via
AskUserQuestion, then STOP and let the user pick. Do NOT run the next skill yourself.

This applies only when the user ran this review STANDALONE. When /autoplan dispatched
you, it owns the hand-off — just write your verdict file and return.

Standalone, by latest Verdict:
- **FAIL** (any type) → 1) Back to /plan (supersede — a new requirement that
  replaces this one; the frozen plan.md is never edited) · 2) Re-review.
- **PASS / PASS_WITH_CONCERNS, software / mixed** → 1) /autoplan — complete + summarize
  reviews (recommended) · 2) /eng-review — add the technical review if not run ·
  3) /scenarios — write the spec · 4) Re-review if still unsure.
- **PASS / PASS_WITH_CONCERNS, document** → 1) /implement — produce the deliverable
  (no scenarios) · 2) Re-review · 3) Back to /plan (supersede).

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/learnings.ts log <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
