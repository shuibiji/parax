---
name: plan
description: |
  First pipeline phase. Turn a vague ask into a verified, evidence-backed
  frozen plan.md inside a fresh plan folder. Search before building,
  evidence over claims, the user decides. 
  plan produces the plan folder and the frozen plan.md.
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

- **plan** — the only writer of the plan folder + frozen plan.md.
- **autoplan** — dispatches sub-reviews and writes the summary verdict to autoplan.md.
- **scenarios** — writes per-plan behavior scenarios (scenarios.md).
- **implement** — one plan = one branch + commits tagged [<plan-id>].
- **review** — per-plan verdict file (review.md); APPROVE unlocks done.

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
   - a clean `review` entry in the ledger (`bun ${CLAUDE_PLUGIN_ROOT}/bin/journal.ts status <plan-dir>`)
     → reviewed and closed (done); the `review-<dt>.md` written alongside is its human report.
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

Turn a fuzzy request into a frozen plan.md in its own plan folder.
Downstream reads it as a why-snapshot; execution truth lives in the
implementation. No code is written here.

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

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/learnings.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

## Iron contract — a plan.md on disk is always a frozen, validated one

Write `plan.md` directly, then validate it (Step 6.2,
`bun ${CLAUDE_PLUGIN_ROOT}/bin/plan.ts validate plan.md <slug>`). It is "frozen"
once (a) validation passes and (b) the user explicitly approves — from that moment
nothing rewrites it. If validation never passes (max 3 tries) or the user walks
away, delete plan.md + the folder — zero traces. So any plan.md that survives on
disk is a validated, approved one; the freeze is enforced by "fail ⇒ delete",
not by a rename dance.

---

## Step 0 — Pre-flight (every run)

1. **Locate the project.** The slug is resolved by preamble — use it directly.

2. **Gate check.** Skipped — plan creates the plan doc. There is nothing to validate yet.

3. **Project rules.** CLAUDE.md is auto-loaded by Claude Code at session start —
   already in context, no manual read needed.

4. **Read the input.** The user's stated ask lives in the conversation —
   Step 0 reads it but never consumes it, Step 1 picks it up verbatim.
   The codebase is scanned in Step 1 via /codegraph.

5. **Load prior learnings.**
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/learnings.ts search <slug> <query>`
   (query = plan + requirements gathering). If matched → "Prior learning applied:
   [key] (conf N, date)".

### Check for an in-flight requirement

One requirement at a time: the "current" one is simply the latest folder. No backlog.
`bun ${CLAUDE_PLUGIN_ROOT}/bin/plan.ts current <slug>` → the latest plan id
(empty = none yet).

- **Empty** → no prior work; proceed to Step 1 (fresh requirement).
- **A latest exists** → is it done? Ask the ledger, not the files. "Reviewed and closed" is a
  machine state — read it from the latest `review` entry, not from the presence of a
  `review-*.md` (that file is the human report, not the state signal). Run
  `bun ${CLAUDE_PLUGIN_ROOT}/bin/journal.ts status ~/.strictest-father/projects/<slug>/<plan-id>`
  and look in `decisions` for the entry whose `type` is `review`:
  - **`review` present with `status:"clean"`** → **Done**. Proceed to Step 1 for the new
    requirement. Being newer, it automatically becomes "the latest" — that is how a new
    requirement supersedes an old one: by recency, no marking needed.
  - **no `review` entry, or its `status` is `issues_found`** (never code-reviewed, or reviewed
    but blocked), or `journal.ts status` exits non-zero (no ledger yet) → **In-flight**. Ask via
    AskUserQuestion: "An in-flight requirement exists: <plan-id>. Continue it, or start a new one
    (the new one becomes the latest)?"
    - **Continue** → EXIT plan; point the user at its next step.
    - **Start new** → Step 1.

Only check ONCE. Do not force.

---

## Step 1 — Code Investigation

All facts come from codegraph or Read. LLM does not fabricate.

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
Type picks the Step 2 questions only. It is NOT persisted in the plan folder name.
The work type is captured in the Problem Statement and Existing Architecture prose sections of plan.md.

**Track** — from what Step 1 actually found:
- Code must be written or changed → **code**
- Pure writing / docs / copy, no code to touch → **non-code**
Uncertain → ask user (code vs non-code).
Track is conversational reference ONLY — it is NOT persisted here. The runtime
authority is autoplan's code-detect signal.

### 1.6 Deepen by type

- **feature** → sufficient; proceed to Step 2

- **fix** → deep-read the target chain:
  - **fix** → trace the bug chain:
    codegraph explore from symptom to root cause (file:line)
    Output: "Bug at file:line → triggered by X → affects Y"

- **refactor** → deep-read all modules:
  codegraph callers → dependency matrix (per module, how many external callers)
  codegraph impact → blast radius of each core entry point
  codegraph explore → source (branches/exceptions/closed loops)
  Output: full module map + call graph + blast radius
  Reverse-engineered requirements from code: each branch → business rule /
    each exception → closed loop or swallowed / dead code → tagged

---

## Step 2 — Challenge the Premise

**Even when the user hands you a fully-formed plan, this step is not optional.** A complete,
confident-looking proposal is the case that most needs premise-challenging — not the one that
earns a skip. You may move faster through questions the user already answered in their proposal,
but you still challenge every premise (and, for a feature, still force ≥2 approaches in Step 4).
Writing down what the user handed you, unexamined, is the failure here.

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

### Load the question set for the detected work type

Run `bun ${CLAUDE_PLUGIN_ROOT}/bin/plan.ts questions <type>`, where `<type>` is the work type
detected from code evidence in Step 1.5 (`feature` | `fix` | `refactor`). It prints that type's
mainline questions, in order, each with 🟢 pass / 🔴 red-flag criteria:
- **feature** → should-it-be-built → what + what's-out → has-anyone-done-it (web) → adopt-or-build
  → why-yours-is-better (web) → blast radius. Then Step 4 produces the approaches.
- **fix** → is-the-bug-real + reproduce (web) → root cause → cost of not fixing → what the fix affects.
- **refactor** → what pain forces it → test coverage to protect it → target structure + steps
  → structure-only guarantee → blast radius.

Ask the questions one at a time, in the printed order. Skip any the user already answered;
never recite as a checklist. Judging the answers (🟢 pass / 🔴 push back / 🟡 label) is YOUR
work, not the script's.

### Common Exit

- 🟢 Pass → continue
- Vague → push once for specificity
- 🟡 Can't answer → label "unverified premise", write to Open Questions, don't block
- All unanswerable → "I won't block you. But if things go wrong halfway,
  these are the first premises to be doubted. They go in the plan doc. Continue?"

---

## Step 3 — Drive the Conversation

NOT a checklist. One question at a time. Direction determined by the previous answer.
The work-type question set from Step 2 is the spine; this step is the rules for HOW you ask.
Narrowest Wedge is defined in the plan doc; the rest goes into the backlog conversationally —
no further splitting step exists.

### 3.1 Interaction Modes

Use AUQ format for every question.

- User vague → push for specificity. "You said X — is it A or B? Any data?"
- User doesn't know → give 2-3 options, take a stance.
  Each: fits scenario / doesn't fit / which one recommended + why.
- User clear → 🟢 advance to next gap.

### 3.2 Stop Conditions

- Every question in the work-type set is covered (or 🟡-labelled)
- User says "that's enough, let's make a plan"
- Proactively: "We still haven't covered X and Y. Discuss now or proceed to solutions?"

---

## Step 4 — How To Do It

How this step runs depends on the work type from Step 1.5:

**feature** — produce real alternatives (this is where the decision is made):
B1. Cost of status quo
B2. Smallest independently verifiable unit
B3. Top risks
B4. 2-3 approaches, each with: source / precedent / known issues. Anchor the spread at two poles:
    one **minimal viable** (smallest diff, ships fastest) and one **ideal architecture** (best
    long-term); an optional third can be a creative/lateral take.
B5. State a **recommendation** with a one-line reason, then let the user pick (direction choice —
    implementation alternatives live in the autoplan Concerns). A clear winner is still a choice
    the user makes, not one you make for them.

**Machine gate (feature only):** fewer than 2 approaches → stop.
  "I only thought of 1 approach. Think of at least one more: the opposite direction,
  or the simplified version. Two side by side lets you see the difference."
  0 approaches → return to B4.

**fix / refactor** — usually ONE sensible path (a bug has one root-cause fix; a refactor has one
target structure). Do NOT force 2-3 alternatives. State the single path as the Recommended
Approach, note the cost of status quo + top risks, and still confirm it with the user in Step 5.

---

## Step 5 — User Sovereignty

5.1 Use AUQ format. Restate understanding: problem / direction / smallest
    verifiable unit / risks / chosen approach / what is out of scope.
    "Correct? How will you know it's done right? What can't I touch? What dependencies
    aren't ready yet?"

5.2 (Optional) outside voice — second opinion before finalizing:

## Outside Voice — Independent Challenge

After the review sections are complete, run ONE independent challenge from a different
context. This is the second pair of eyes on the whole plan — not a re-run of the sections.
Never block on unavailability.

**Which voice runs (pick ONE):**
`bun ${CLAUDE_PLUGIN_ROOT}/bin/codex.ts probe` → exit 0 = Codex available.
- Codex available → run Codex: `<prompt> | bun ${CLAUDE_PLUGIN_ROOT}/bin/codex.ts run review`
  (Bash timeout 300000). Present verbatim under `CODEX SAYS:`. `source = "codex"`.
- Codex unavailable (probe exit != 0, or it errors/times out) → fall back to ONE Claude
  subagent (Agent tool, foreground — NOT run_in_background), fresh context, same prompt.
  Present under `OUTSIDE VOICE (Claude subagent):`. `source = "claude"`.
- Both unavailable → "Outside voice unavailable. Continuing." `source = "unavailable"`.

The challenge prompt: find what the review missed — unstated assumptions that survived,
overcomplexity, feasibility risks taken for granted, missing dependencies, whether this is
even the right thing to build. Be direct, terse, no compliments.

**User Sovereignty.** Outside-voice findings are INFORMATIONAL until the user approves each.
For each point of tension with the review, AskUserQuestion (state your recommendation + why):
- A) Accept the outside voice (apply the change)
- B) Keep the current approach
- C) Investigate further

Cross-context agreement is a strong signal, not permission to auto-apply. The user decides.
No tension → "No tension — the outside voice agrees."

---

## Step 6 — Write (all side effects live here; products = the folder + plan.md)

## Plan Sections

The doc is a FROZEN why-snapshot: plan writes it once, nothing ever writes it
again. It carries NO frontmatter normally — work type is captured in the Problem Statement and Existing Architecture prose sections.
The ONLY exception: when this doc
replaces an older plan, prepend exactly this 3-line block (the validator
rejects any other header key AND a bare `supersedes:` line outside the fences):

```text
---
supersedes: <old plan id>
---
```

### Section Order (all 12 ALWAYS present — empty ones say "none", never omit a heading)

| # | Section | Content Source | Consumer |
|---|---------|---------------|----------|
| 1 | Problem Statement | Step 0+1 full picture + Step 3 goals/non-goals merged into the narrative | LLM (autoplan/scenarios/implement) |
| 2 | Status Quo | Step 1 — the concrete current behavior/workflow that exists today | LLM (autoplan/eng-review) |
| 3 | Existing Architecture | Step 1.6 — refactor/fix: deep read; feature: the surrounding hook-up points it will attach to (not a full deep read) | LLM (eng-review) |
| 4 | Premises | Step 2+3, each marked ✅ confirmed / ⚠️ revised / ❌ rejected | autoplan premise gate (hard: ≥1 confirmed) |
| 5 | Cross-Model Perspective | Step 5.2 outside voice (Codex/subagent) independent read; "none — second opinion not run" if it didn't run | LLM (autoplan) |
| 6 | Constraints | Step 3+5, prose constraints + red lines (no numbering scheme) | LLM (implement/review) |
| 7 | Narrowest Wedge | Step 4 — the smallest independently shippable slice; | LLM (scenarios) |
| 8 | Approaches Considered | Step 4 — `### Approach A/B`, each with source/precedent/known-issues. feature: ≥2 (minimal-viable + ideal-architecture poles); fix/refactor: usually 1, say why | LLM (implement) |
| 9 | Recommended Approach | Step 4 — the one selected, stated on its own | LLM (implement) |
| 10 | Risks & Drawbacks | Step 3+4 | LLM (implement/review) |
| 11 | Dependencies | Step 3 — blockers/prerequisites; "none" if there are none | LLM (implement) |
| 12 | Open Questions | Step 2 (🟡 unverified premises) + Step 3 (dynamic asked but unsettled); "none" if all settled | Human reference |

Acceptance criteria are NOT a doc section: per-plan scenarios produced by
scenarios ARE the acceptance standard (so there is no Success Criteria section).
Hard-consumed section: Premises. The rest are prose for LLM and human readers.
Every heading is ALWAYS present — a section with nothing to say writes "none"
(a missing heading is ambiguous in a frozen doc: "nothing here" vs "forgot it").

### Write Rules (write → validate → freeze; fail ⇒ delete)

- The plan folder + id come from `plan.ts init <slug> <branch>` (Step 6.1)
- Write `plan.md` directly INSIDE the plan folder, then validate it
  (`plan.ts validate plan.md <slug>`). It is frozen once validation passes AND
  the user explicitly approves — from then on nothing rewrites it
- Fail path: validation never passes (max 3 tries) or the user walks away →
  delete plan.md + the folder, zero traces. Any plan.md that survives is validated

### 6.1 Requirement id + folder

`bun ${CLAUDE_PLUGIN_ROOT}/bin/plan.ts init <slug> <branch>`
(BRANCH comes from the user — pick a short kebab name for the git branch.
The script prints `{USER}-{BRANCH}-{YYYYMMDD}-{HHMMSS}` and creates the folder).

### 6.2 Write plan.md → validate → freeze

Write `plan.md` directly inside the new folder. Normally NO frontmatter; route C
is the only exception — prepend exactly this 3-line block (the validator rejects a
bare `supersedes:` line and any other header key):

```text
---
supersedes: <old plan id>
---
```

Validate (script, not by eye):
`bun ${CLAUDE_PLUGIN_ROOT}/bin/plan.ts validate plan.md <slug>`
(passing <slug> also verifies the supersedes target folder exists — a typo'd id dies here)
- **pass + user's explicit nod** → frozen. From now on nothing may write this file.
- **fail** → fix plan.md per the printed errors, re-validate. **Max 3 attempts.**
  Still failing after 3 → tell the user "couldn't pass structure validation in 3 tries
  (likely a generation issue) — here are the errors", delete plan.md + the folder.
- **user walks away** → delete plan.md + the folder, exit with zero traces.

### 6.3 Log the plan record to the journal

Once plan.md is frozen, append one record to the project journal so downstream skills read the
work type instead of re-deriving it from prose:

`bun ${CLAUDE_PLUGIN_ROOT}/bin/journal.ts log <plan-dir> '{"type":"plan","status":"clean","plan_type":"<feature|fix|refactor>","commit":"<short-sha>"}'`

- `plan_type` is the work type detected in Step 1.5 — the one machine-readable copy, so a
  downstream skill reads it via `journal.ts status` instead of re-judging the type. It only
  shifts emphasis (a `fix` leans on regression, a `refactor` on blast radius, a `feature` on
  the contract); no downstream skill branches its pass/fail logic on it.
- `status` is always `clean` here (a frozen plan.md exists; this is not a review verdict).
- Log fails after one retry → note it and continue; the frozen plan.md still stands, the record
  can be re-logged. Do NOT delete the plan over a journal-write failure.

### 6.4 (Optional) Learnings

Only if this session produced a durable insight (see Capture learnings below).

### 6.5 Exit

plan.md is frozen and the plan record is logged.

## Next Steps (suggest + stop — never auto-invoke)

Before presenting, read the output preference:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/config.ts get explain_level` → `default` | `terse`
(terse = trim the prose to the bare options).

Read the change scope once: `bun ${CLAUDE_PLUGIN_ROOT}/bin/diff-scope.ts`
→ `{stacks, scopes, diffLines, testFw}`. Treat `backend` or `frontend` in
`scopes` as the code path; otherwise use the non-code path. `stacks` is project
context, not proof this diff changed code. Present the matching options via
AskUserQuestion, then STOP and let the user pick. Do NOT run the next skill yourself.

plan.md is frozen. Offer:
- **code path**: 1) /autoplan — one-shot, runs every review (recommended) ·
  2) /plan-review — just the foundational review · 3) Not now — leave it; review later.
- **non-code path**: 1) /plan-review — foundational review (recommended) · 2) Not now.

"Not now" is a plain suggestion — nothing is recorded; the frozen plan.md just waits.

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/learnings.ts log <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
