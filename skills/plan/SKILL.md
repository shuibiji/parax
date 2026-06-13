---
name: plan
description: |
  First pipeline phase. Turn a vague ask into a verified, evidence-backed
  frozen design doc inside a fresh requirement folder. Search before building,
  evidence over claims, the user decides. Splitting into tasks happens later
  at /split — plan produces exactly two things: the folder and design.md.
  Use when asked to "plan a feature", "break down a requirement", "design X".
allowed-tools:
  - Bash
  - Read
  - Glob
  - Grep
  - Write
  - Edit
  - WebSearch
  - Agent
  - AskUserQuestion
triggers:
  - plan this feature
  - break down the requirement
  - 规划 / 需求拆解
preamble-tier: 3
metadata:
  sf-type: pipeline
  sf-module: plan
  version: "3.0.0"
---

<!-- PREAMBLE (tier 3) -->
<!-- preamble:env -->
Resolve the project slug ONCE at entry:
`slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")`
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
## Pipeline

SF gates work through a fixed-phase pipeline. Each phase has a corresponding
skill and consumes specific artifacts in the requirement folder.

`plan → autoplan → scenarios → implement → review`

- **plan** — the only writer of the requirement folder + frozen design.md.
- **autoplan** — dispatches sub-reviews and writes the summary verdict to autoplan.md.
- **scenarios** — writes per-requirement behavior scenarios (scenarios.md).
- **implement** — one requirement = one branch + commits tagged [<req-id>].
- **review** — per-requirement verdict file (review.md); APPROVE unlocks done.

Gates (sf-phase-gate) enforce artifact presence before each phase. Done stamps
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
  `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-routing-block.ts` to `./CLAUDE.md`
  (optionally git add + commit).
- Decline → `touch ~/.strictest-father/projects/{slug}/routing-declined`.

Skip silently if already present or declined.
## Context Recovery

On resume or after compaction, restore work state in two layers:

1. **Position** — list requirement folders at
   `~/.strictest-father/projects/<slug>/` to find the active requirement.
   Each folder holds a design.md when plan completed; an autoplan.md when
   review passed; a scenarios.md when the spec is written.

2. **Content** — for the active requirement, read the artifact chain:
   `design.md` (frozen why-snapshot) → `autoplan.md` (review verdict +
   summary) → `scenarios.md` (behavior spec). Each artifact knows exactly
   one thing; there are no duplicate facts and no tombstone files.

Phase probe: `autoplan.md` with `Verdict: PASS` or `PASS_WITH_CONCERNS`
→ /scenarios ready. `scenarios.md` present → /implement ready.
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

Turn a fuzzy request into a frozen design doc in its own requirement folder.
Downstream reads it as a why-snapshot; execution truth lives in the task
ledger that /split creates later. No code is written here.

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

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-search.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

## Iron contract — never a half-formed design.md on disk

Draft first, freeze on rename: write `.draft-design.md` inside the requirement
folder, validate it via
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-design-validate.ts <draft> <slug>` (Step 6.2),
and only `mv` it to `design.md` on (a) validation pass and (b) explicit user
approval. The mv is the freeze moment. On abort, delete the draft and the
empty folder — zero traces. `design.md` never exists in a broken state.

---

## Step 0 — Pre-flight (every run)

0. **Self-check.** Verify `${CLAUDE_PLUGIN_ROOT}` exists and contains a `bin/` directory.
   If not → stop. "Plugin not installed."

1. **Locate the project.** The slug is resolved by preamble — use it directly.

2. **Gate check.** Skipped — plan creates the design doc. There is nothing to validate yet.

3. **Read the rules.** Read CLAUDE.md (project rules).

4. **Read the input.** The user's stated ask lives in the conversation —
   Step 0 reads it but never consumes it, Step 1 picks it up verbatim.
   The codebase is scanned in Step 1 via /codegraph.

5. **Load prior learnings.**
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-search.ts search <slug> <query>`
   (query = plan + requirements gathering). If matched → "Prior learning applied:
   [key] (conf N, date)".

### Scan requirement folders

`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts status <slug>` →
JSON per requirement:
└─ `in-progress` (n/N done, status distribution, lastUpdated)
└─ `planned-not-split` — has design.md but no tasks.jsonl (stuck before /split)
└─ `closed` — all rows done/close (archive, ignore)
Corrupt lines surface as WARN counts, never silently dropped.

### Route

(entry-aware; the ask the user arrived with lives in the conversation):
└─ No unfinished folders → straight to Step 1 with the stated ask.
└─ Unfinished folders exist, user ARRIVED WITH a requirement (typed ask or
   routing trigger — the common case):
   first compare the stated ask against each unfinished folder (folder TYPE +
   design.md Problem Statement). Then:
   · Same work as an unfinished folder → this is a RESUME wearing new-plan
     clothes. Recommend A: point to the right phase and **EXIT plan**.
     Phase probe (script, not file-reading): rows open with `todo` in the
     status JSON's byStatus → /scenarios (it skips non-code tasks itself),
     no `todo` left → /implement;
     `planned-not-split` → run `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-phase-gate.ts split <slug> <req>`:
     exit 0 → /split (verdict已在), exit 1 → /autoplan (评审未收尾) —
     resuming never re-runs plan; the design existed before the rows did.
     Say explicitly: choosing A abandons this session's stated ask as a new plan.
   · Different work → the list is a ONE-LINE reminder, not a blocking question
     (format: "unfinished: <req-id> in progress <done>/<total> | <req-id>
     planned-not-split" — fill from the status JSON, never echo literals).
     Default to B —
     proceed to Step 1 with the stated ask, old folders untouched. Offer C
     only if the user says this ask REPLACES an old one → remember the old
     requirement id; Step 6.3 closes the old ledger.
└─ Invoked BARE (no requirement stated) → the three-way question IS the
   opening: **A Continue one** (route as above and exit) / **B Start new**
   (then ask what to build) / **C Supersede an old one**.
   Use AUQ format (see above) for this question.
Only check ONCE at Step 0. Do not force.

---

## Step 1 — Code Investigation

All facts come from codegraph or Read. LLM does not fabricate.

## Code Investigation Rules

Every fact must come from codegraph or Read, or be marked "unverified". Do not fabricate.

### Availability

Call /codegraph (external adapter). It owns the availability probe; the caller degrades:
- Available → use all codegraph structured data
- Unavailable → codegraph outputs "unavailable", plan degrades to Glob + Read + grep
- Plan does NOT re-run codegraph's own probe (but does execute the fallback below)

### Degrade path

| Priority | Tool | Degrade |
|----------|------|---------|
| Module structure | codegraph files | Glob top-level dirs + build files |
| Related code | codegraph explore | Grep keywords + Read key files |
| Caller relationships | codegraph callers | grep class/method name across project |
| Deep read (change) | codegraph explore full chain | Read file by file, grep calls |
| Deep read (refactor) | codegraph callers/impact/explore | grep every public method; Read core files |

### Marking

- codegraph source → mark "[source: codegraph]"
- Degraded source → mark "[source: Glob/Read, non-indexed]" or "🟡 callers from grep, may miss some"
- Neither available → mark "🟡 not obtained"

### Type determination

Judge from code evidence, NOT from user's wording:

- No trace of this functionality in code → **feature**
- Functionality exists, user wants different behavior → **change**
- Functionality exists, structure to change or code is rotting → **refactor**

Uncertain → ask the user, show code evidence.

### 1.1 Call /codegraph

Call /codegraph skill (external adapter — it owns the availability probe; the caller degrades).
- Available → use all codegraph structured data
- Unavailable → degrade to Glob + Read + grep (as defined above)
- Do not re-run codegraph's own probe (but do execute the fallback)

### 1.2 Get module structure

Priority: codegraph files → output: module name (N files, N symbols)
Degrade: Glob top-level dirs + build files. Mark source.

### 1.3 Find relevant code

Extract class/method/module names from user's description.
Priority: codegraph explore → relevant symbol source
Degrade: Grep keywords + Read key files. Mark source.

### 1.4 Check caller relationships

(Only if 1.3 found relevant code.)
Priority: codegraph callers → list all callers
Degrade: grep class/method name project-wide. Mark 🟡 "may miss dynamic dispatch."

### 1.5 Determine type + track

**Type** — from code evidence, NOT user's wording:
- No trace in code → **feature**
- User reports a concrete bug (with evidence: logs/repro/trace) → **fix**
- Functionality exists, changing structure/approach or adding variant → **refactor**
Note: "change existing behaviour" is refactor unless it's so different it becomes a feature.
Uncertain → ask user, show code evidence.
Type goes two places: it picks the Step 2 questions, and it becomes the TYPE
slot of the requirement folder name at Step 6.1.

**Track** — from what Step 1 actually found:
- Code must be written or changed → **code**
- Pure writing / docs / copy, no code to touch → **non-code**
Uncertain → ask user (code vs non-code).
Track is conversational reference ONLY — it is NOT persisted here. The runtime
authority is autoplan's code-detect signal plus /split's per-row ruling.

### 1.6 Deepen by type

- **feature** → sufficient; proceed to Step 2

- **change** → deep-read the target chain:
  codegraph explore full chain (entry → core → exit)
  Output: "N files: A (entry, called by X, file:line) → B (core, N branches,
  file:line) → C (output, file:line)"

- **refactor** → deep-read all modules:
  codegraph callers → dependency matrix (per module, how many external callers)
  codegraph impact → blast radius of each core entry point
  codegraph explore → source (branches/exceptions/closed loops)
  Output: full module map + call graph + blast radius
  Reverse-engineered requirements from code: each branch → business rule /
    each exception → closed loop or swallowed / dead code → tagged

---

## Step 2 — Challenge the Premise

**Use the AUQ format (see AskUserQuestion Format above) for every question.**
One question at a time. Wait for answer.
Can't answer → 🟡 label "unverified premise", do NOT block. Write into Open Questions.

## Question Format

Every question follows this structure. Do not skip any section.

### Evidence Standard

Each question must define:

- **🟢 Pass**: what a specific, evidence-backed answer looks like
- **🔴 Red flag**: what a vague, hand-waving, or unverified answer looks like
- **🟡 Unverified premise**: user cannot answer → label it, DO NOT block. Write into Open Questions.

### Example (BAD vs GOOD)

Every question must include concrete BAD and GOOD examples showing the difference
between a weak answer (accepted without challenge) and a strong one (specific,
evidence-backed, pushed deeper).

```
[Example]
BAD: "..."  ← accepting the surface-level answer
GOOD: "..." ← pushing for evidence, naming specific people/costs/events
```

### Interaction Modes

1. **User is vague** → push for specificity. "You said X. A or B? Do you have data?"
2. **User doesn't know** → give 2-3 concrete options with stance.
   Each option: what scenario it fits / what scenario it doesn't / which one is recommended and why.
3. **User is clear** → 🟢 advance to next gap.

### Rules

- One question at a time. Wait for the answer before asking the next.
- The direction of the next question is determined by the previous answer — NOT a checklist order.
- Do not repeat questions the user already answered.
- Do not ask more than 5 dynamic questions (from domain checklist search).

### Load the questions for the detected type (on demand)

Run `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-plan-questions.ts <feature|change|refactor>`
(type from Step 1.5). It prints this type's two Step 2 questions (with 🟢/🔴
criteria and BAD/GOOD demonstrations) AND the Step 3.1 fixed-dimension table —
content is loaded only for the one type in play, never all three. Ask the two
questions per the rules above; keep the dimension table for Step 3.1.
Judging the answers (🟢 pass / 🔴 push back / 🟡 label) is YOUR work, not the script's.

### Common Exit

- 🟢 Pass → continue
- Vague → push once for specificity
- 🟡 Can't answer → label "unverified premise", write to Open Questions, don't block
- All unanswerable → "I won't block you. But if things go wrong halfway,
  these are the first premises to be doubted. They go in the design doc. Continue?"

---

## Step 3 — Conversational Requirements

NOT a checklist. One question at a time. Direction determined by previous answer.
LLM holds: fixed dimensions (must cover) + dynamic dimensions (search results).
Scope-split judgment is NOT plan's job anymore — the granularity ruler lives at
/split; here you only press the wedge (F3/R3) conversationally.

### 3.1 Fixed Dimensions

Cover every dimension in the table that `sf-plan-questions.ts` printed at Step 2
(F3/F4 for feature, C3/C4 for change, R3/R4 for refactor — including the wedge
follow-through where present). These are NOT questions to recite in order —
they are gaps to fill conversationally.

### 3.2 Dynamic Dimensions

## Dynamic Domain Checklist

Run ONCE at the start of Step 3, before any questions. Do not run per-question.

### Procedure

1. Extract 2-4 domain keywords from the user's description + Step 1 code analysis.
   Example: user says "add Redis distributed lock" → keywords: redis, distributed-lock, redisson

2. Privacy gate (ask BEFORE any external search):
   "Search with generalized terms only — no project name, no internal identifiers?"
   - Agree → proceed using the generalized keywords only
   - Decline → skip dynamic dimensions, use fixed dimensions only,
     mark 🟡 "dynamic dimensions skipped — privacy"

3. Search for the domain checklist with the native WebSearch tool:
   "{generalized keywords} requirements checklist what to ask"

4. If search succeeds:
   - Extract domain dimensions from search results
   - Each dimension MUST cite its source URL
   - Form a temporary checklist

5. If search fails OR WebSearch unavailable:
   - Skip dynamic dimensions entirely
   - Fall back to fixed dimensions only
   - Mark 🟡 "dynamic dimensions skipped — search unavailable"

6. Compare coverage:
   - User already covered → skip
   - Not covered → candidate question
   - Hard limit: max 5 dynamic questions total

7. Each dynamic question must:
   a) Point to the specific gap: "You mentioned X, but didn't address Y"
   b) Explain why Y matters in this domain (one sentence)
   c) Cite the search source: "Redis official docs mention this (URL)"

### Do NOT

- Fabricate dimensions without a search source
- Skip dynamic dimensions silently — always mark skipped or used
- Run more than one search per plan invocation
- Search before clearing the privacy gate, or with project/internal identifiers

### 3.3 Interaction Modes

Use AUQ format for every question.

- User vague → push for specificity. "You said X — is it A or B? Any data?"
- User doesn't know → give 2-3 options, take a stance.
  Each: fits scenario / doesn't fit / which one recommended + why.
- User clear → 🟢 advance to next gap.

### 3.4 Stop Conditions

- All fixed dimensions covered + no critical dynamic gaps
- User says "that's enough, let's make a plan"
- Proactively: "We still haven't covered X and Y. Discuss now or proceed to solutions?"

---

## Step 4 — How To Do It

B1. Cost of status quo
B2. Smallest independently verifiable unit
B3. Top risks
B4. 2-3 approaches, each with: source / precedent / known issues
B5. User picks one (direction choice — implementation alternatives per task live in the ledger)

**Machine gate:** fewer than 2 approaches → stop.
  "I only thought of 1 approach. Think of at least one more: the opposite direction,
  or the simplified version. Two side by side lets you see the difference."
  0 approaches → return to B4.

---

## Step 5 — User Sovereignty

5.1 Use AUQ format. Restate understanding: problem / direction / smallest
    verifiable unit / risks / chosen approach / what is out of scope.
    "Correct? How will you know it's done right? What can't I touch? What dependencies
    aren't ready yet?"

5.2 (Optional) outside voice:
    Concurrent: Claude subagent (Agent tool) + codex (run.ts).
    Per dimension: agree = CONFIRMED / differ = DISAGREE → ask user.
    Codex unavailable → single voice, do not block.

---

## Step 6 — Write (all side effects live here; products = the folder + design.md)

## Design Doc Sections

The doc is a FROZEN why-snapshot: plan writes it once, nothing ever writes it
again. It carries NO frontmatter normally — type lives in the folder name,
per-task type/track live in ledger rows. The ONLY exception: when this doc
replaces an older requirement, prepend exactly this 3-line block (the validator
rejects any other header key AND a bare `supersedes:` line outside the fences):

```text
---
supersedes: <old requirement id>
---
```

### Section Order (all 12 ALWAYS present — empty ones say "none", never omit a heading)

| # | Section | Content Source | Consumer |
|---|---------|---------------|----------|
| 1 | Problem Statement | Step 0+1 full picture + Step 3 goals/non-goals merged into the narrative | LLM (autoplan/split/scenarios/implement) |
| 2 | Status Quo | Step 1 — the concrete current behavior/workflow that exists today | LLM (autoplan/tech-review) |
| 3 | Existing Architecture | Step 1.6 — refactor/change: deep read; feature: the surrounding hook-up points it will attach to (not a full deep read) | LLM (tech-review) |
| 4 | Premises | Step 2+3, each marked ✅ confirmed / ⚠️ revised / ❌ rejected | autoplan premise gate (hard: ≥1 confirmed) |
| 5 | Cross-Model Perspective | Step 5.2 outside voice (Codex/subagent) independent read; "none — second opinion not run" if it didn't run | LLM (autoplan) |
| 6 | Constraints | Step 3+5, prose constraints + red lines (no numbering scheme) | LLM (implement/review) |
| 7 | Narrowest Wedge | Step 4 — the smallest independently shippable slice; the rest goes to backlog | LLM (split) |
| 8 | Approaches Considered | Step 4 — `### Approach A/B`, each with source/precedent/known-issues (machine gate: ≥2) | LLM (implement) |
| 9 | Recommended Approach | Step 4 — the one selected, stated on its own | LLM (implement) |
| 10 | Risks & Drawbacks | Step 3+4 | LLM (implement/review) |
| 11 | Dependencies | Step 3 — blockers/prerequisites; "none" if there are none | LLM (implement) |
| 12 | Open Questions | Step 2 (🟡 unverified premises) + Step 3 (dynamic asked but unsettled); "none" if all settled | Human reference |

Acceptance criteria are NOT a doc section: per-task scenarios produced by
scenarios ARE the acceptance standard (so there is no Success Criteria section).
Hard-consumed section: Premises. The rest are prose for LLM and human readers.
Every heading is ALWAYS present — a section with nothing to say writes "none"
(a missing heading is ambiguous in a frozen doc: "nothing here" vs "forgot it").

### Write Rules (draft-first, freeze on mv)

- The requirement folder + id come from `sf-requirement-init.ts <slug> <TYPE>` (Step 6.1)
- Write the draft as `.draft-design.md` INSIDE the requirement folder, validate
  the draft, and only `mv` it to `design.md` on validation pass + explicit user
  approval — the mv IS the freeze moment; design.md never exists half-formed
- Abort path: delete the draft and the empty folder — zero traces left behind

### 6.1 Requirement id + folder

`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-requirement-init.ts <slug> <feature|refactor|fix> <branch>`
(TYPE from Step 1.5; BRANCH comes from the user — pick a short kebab name for the git branch.
The script prints `{USER}-{TYPE}-{BRANCH}-{YYYYMMDD}-{HHMMSS}` and creates the folder).

### 6.2 Draft → validate → freeze

Write `.draft-design.md` inside the new folder. Normally it carries NO
frontmatter; route C is the only exception — prepend exactly this 3-line block
(the validator rejects a bare `supersedes:` line and any other header key):

```text
---
supersedes: <old requirement id>
---
```

Then validate (script, not by eye):
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-design-validate.ts <draft> <slug>`
(passing <slug> also verifies the supersedes target folder exists — a typo'd id dies here, not at 6.3)
- pass + user's explicit nod → `mv .draft-design.md design.md` ← the freeze
  moment; from now on nothing may write this file
- fail → fix the draft per printed errors, re-validate (no half-formed
  design.md ever exists on disk)
- user walks away → delete the draft and the empty folder, exit with zero traces

### 6.3 Supersede branch (route C only)

- Old folder has tasks.jsonl → close every live row in ONE atomic call
  (per-row closes jam on dependency order; the batch command cannot):
  `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts close-requirement <slug> <oldReq> "superseded by <newReq>"`
  (stdout reports {closed: N}; done/closed rows stay untouched; idempotent).
- Old folder has only design.md (stuck before split) → no ledger to close;
  the supersedes header is the whole pointer.

### 6.4 (Optional) Learnings

Only if this session produced a durable insight (see Capture learnings below).

### 6.5 Exit

→ "Frozen. Run /autoplan to review this design." (autoplan reads design.md;
   /split will give birth to the ledger after the verdict.)

_Outside voice (optional)_: dual-voice challenge — a Claude subagent (Agent tool) AND codex via the unified adapter `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-codex-run.ts <mode>` (prompt on stdin; returns JSON {status, agent_text, has_p1, ...} — present agent_text verbatim, never invoke the codex CLI directly). You merge their judgments per-dimension (agree=CONFIRMED / differ=DISAGREE→ask user / status≠ok=single voice, do not halt). Each runs once; never auto-applied.

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-log.ts <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
