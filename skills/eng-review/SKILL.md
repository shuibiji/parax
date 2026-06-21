---
name: eng-review
description: |
  Technical sub-review that clarifies HOW to build a code-bearing plan, before
  any code. Six dimensions: implementation contract, how-to-build + reuse,
  dependencies & unknowns, impact & failure modes, test strategy, complexity
  brake. Runs only when the code signal is true (autoplan code-detect). Writes
  eng-review-<dt>.md to the plan folder — its own verdict file that autoplan reads to
  build the summary report, plus an independent outside-voice challenge.
allowed-tools:
  - Bash
  - Read
  - Write
  - Edit
  - AskUserQuestion
  - Agent
triggers:
  - tech review
  - review architecture
  - 技术评审
preamble-tier: 3
metadata:
  sf-type: pipeline
  sf-module: eng-review
  version: "4.0.0"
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

Technical review of a code-bearing plan, before any code is written. Writes
eng-review-<dt>.md — its own verdict file that autoplan reads to build the summary.

**Scope:** eng-review clarifies HOW to build the plan across six dimensions —
implementation contract, how-to-build + reuse, dependencies & unknowns, impact &
failure modes, test strategy, complexity brake. It runs before code exists, so there
is no diff to review here: scope-drift detection, the adversarial diff pass, and the
parallel checklist review belong to /review (the code phase), not to this plan-stage
review. eng-review runs only when the code signal is true (autoplan code-detect); a
pure-doc requirement skips it.

**Second opinion:** an independent outside-voice challenge from a different AI model
runs as a standard step (see below). It never gates on its own — its findings feed
this review's verdict.

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/learnings.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

---

## Step 0 — Pre-flight (every run)

1. **Locate the plan.** Plans are folders under the project; the
current one is simply the latest by datetime (no backlog, no status registry).
- Dispatched, or a plan id was given → use it directly.
- Otherwise → `bun ${CLAUDE_PLUGIN_ROOT}/bin/plan.ts current <slug>`
  → prints the latest plan id (empty = none yet).
  - Empty → STOP. "No plan found — run /plan first."
  - Otherwise → use it. State "Working on: <plan-id>".

Whether that plan is at the right phase for THIS step is decided by this
skill's own gate below (not here).

2. **Gate the plan doc.**
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/plan.ts validate <plan.md> <slug>`
   - exit 0 → proceed.
   - exit ≠ 0 → BLOCKED. Stop.

3. **Check the diff scope.**
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/diff-scope.ts <base>` → `{stacks, scopes, ...}`.
   eng-review is for code changes; no `backend`/`frontend` in scopes → there is no
   engineering change to review, stop. `stacks` is project context, not proof this diff changed code.
   - diff-scope errors / empty → default to proceed (over-reviewing is harmless).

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

## Step 1 — Implementer Readiness Check

Dispatch an independent reviewer subagent via the Agent tool. It has fresh context and sees only
the frozen plan.md — not the brainstorming conversation. This is the engineering lens that
plan-review does not cover: not "is the requirement good?" (plan-review owns completeness,
consistency, scope, wording) but "can a developer build it from here?"

### Two questions only

1. **Clarity for the implementer** — Could an engineer start coding from this plan without
   stopping to ask what something means? Name any spot where they would have to guess intent,
   an interface, an error behaviour, or a data shape.
2. **Feasibility** — Can this actually be built with the stated approach against the current
   codebase, or is there hidden complexity / a wrong assumption that breaks the approach?

Do NOT re-audit completeness, consistency, or scope — plan-review already did, and a second pass
on the same dimensions invents findings where none exist.

### Subagent output

A readiness verdict (ready / not-ready) plus, when not ready, a numbered list — each item with
its question (clarity or feasibility), a concrete description, and what the plan would need to
become buildable.

### What to do with the findings

plan.md is FROZEN — never edit it to "fix" a finding. Each unresolved clarity/feasibility gap
becomes a finding carried into Step 2's verdict; a genuine design hole routes back to /plan via
supersede (a new plan.md that replaces this one). There is no fix-and-re-dispatch loop here.

If the subagent fails, times out, or is unavailable — skip this check, tell the user "Implementer
readiness check unavailable — proceeding to the technical review", and continue. It is a quality
bonus, not a gate.

### When dispatched by /autoplan

Skip this standalone step — autoplan runs plan-review immediately before, and the
clarity/feasibility lens is folded into the technical dimensions there.

---

## Step 2 — Technical Review of the Plan

These six dimensions clarify HOW to build the plan, so a developer can start coding without
inventing the design. No new diff exists yet, so cite existing code (codegraph / Read) where the
plan touches it, and reason about the proposed approach where it does not. The dimensions are the
same for every work type; the detected `plan_type` only shifts WHERE you press hardest — a `fix`
leans on ④ + ⑤ (regression), a `refactor` on ④ (blast radius / compatibility), a `feature` on
① + ② — it never changes what makes a verdict FAIL.

**Copy this checklist into your response. Tick each box as you finish.** You MUST NOT move to
the verdict with any box unticked. A section with genuinely zero findings still MUST be evaluated
— say "No issues, moving on"; an empty box is never a pass.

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

### ① Implementation contract
- [ ] Make the plan executable for a developer: name the inputs and outputs, the state it
  reads/changes, what each error path returns, the data shape it produces/consumes, and any
  API/interface contract it must honour. Where the plan leaves these as prose, pin them down.
- Record the contract as the `### Implementation Contract` block in the verdict file (prose, not
  a journal field — scenarios writes Gherkin against it, implement codes the error returns from it).

### ② How to build it + reuse
- [ ] Which modules/layers the change lives in, and the implementation path through them.
- Reuse first: what existing code/stack already solves part of this? The plan MUST reuse it
  rather than rebuild a parallel one — name the existing symbol/file it should lean on. A plan
  that reinvents something the codebase already has is a finding.

### ③ Dependencies & unknowns
- [ ] Walk plan.md's `## Dependencies` and `## Open Questions` sections item by item. Tag each:
  **resolved** (no action) · **spike** (must investigate before coding) · **deferred** (known,
  non-blocking, recorded). A `## Open Questions` item that is blocking AND still unresolved is a
  finding — you cannot start coding on an open blocker.

### ④ Impact & failure modes
- [ ] **Blast radius:** which callers/modules the change affects (codegraph callers/impact);
  is it backward-compatible, or does it break a contract existing callers depend on?
- [ ] **Failure modes:** for each new codepath, one realistic production failure (timeout, nil
  ref, race, stale data) and whether (1) a test covers it, (2) error handling exists, (3) the
  user sees a clear error or a silent failure. No test AND no error handling AND silent →
  flag as a **critical gap**.

### ⑤ Test strategy
- [ ] For each success criterion in plan.md: name the command that will prove it, taken from the
  project's build config — never invented from memory. Identify coverage gaps the plan misses.
- [ ] **Regression rule (mandatory).** If the plan changes existing behaviour and the change
  could break a path existing callers rely on, the plan MUST include a regression test as a
  critical requirement, not an option. A regression is: the plan changes existing behaviour, the
  current suite doesn't cover the changed path, and the change adds a new failure mode for
  existing callers. When unsure, require the test anyway. (This flags a missing test in the
  PLAN; /review later confirms the test exists in the diff.)

### ⑥ Complexity brake
- [ ] Is the slice too big to build safely? Smell test: it touches a large number of modules,
  introduces several new abstractions, or cannot be expressed as a small set of scenarios.
- Too big → this is a **scope error, not an acceptable risk**: do NOT emit a task list, do NOT
  waive it. FAIL and route back to /plan to narrow the Narrowest Wedge (supersede). Decomposition
  belongs to plan's wedge and to scenarios, never here.

**For each issue found in any dimension, call AskUserQuestion individually — one issue per
call.** Present 2-3 options (include "do nothing" where reasonable), state your recommendation
with a one-line reason, and **STOP**: do NOT proceed to the next dimension or assign a verdict
until the user responds. plan.md is frozen — you are surfacing issues for the verdict, not
patching the plan; a confirmed design hole routes back to /plan (supersede), it is not fixed
here. An "obvious fix" is still an issue and still needs explicit approval.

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
1. Quote the specific code line (or plan.md sentence) that motivates the finding — file:line + verbatim text.
2. If you cannot quote the motivating line(s), the finding is unverified. Force its confidence to 4-5
   (suppressed from main report, goes to appendix only).
3. Do not work around this by inventing speculative confidence 7+.

### Finding format

`[SEVERITY] (confidence: N/10) file:line — description`

Example:
`[P1] (confidence: 9/10) src/auth/login.ts:42 — SQL injection via string interpolation`
`[P2] (confidence: 5/10) src/api/users.ts:18 — Possible N+1 query, verify with production logs`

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

**Persist.** After the challenge, log one machine record so the standalone review leaves a trail:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/journal.ts log <plan-dir> '{"type":"outside-voice","status":"clean|issues_found","source":"codex|claude|unavailable","phase":"eng-review","commit":"<short-sha>"}'`
`status` = clean if the outside voice raised no unresolved finding, else issues_found.
(Run via /autoplan instead → autoplan runs its own dual voices and logs autoplan-voices;
this section is skipped there.)

**Outside Voice Integration Rule:** outside-voice findings are INFORMATIONAL until the user
explicitly approves each one — even when you agree. Cross-model consensus is a strong signal,
not a decision.

### Required outputs
- **NOT in scope** — work considered and explicitly deferred, one-line rationale each.
- **What already exists** — existing code/flows that already partially solve sub-problems
  here, and whether the plan reuses them or needlessly rebuilds them.
- **Diagrams** — the plan should use ASCII diagrams for any non-trivial data flow / state
  machine / pipeline; name the implementation files that should carry inline diagram comments.
- **Failure modes** — for each new codepath, list one realistic production failure (timeout,
  nil ref, race, stale data) and whether (1) a test would cover it, (2) error handling exists,
  (3) the user sees a clear error or a silent failure. No test AND no error handling AND
  silent → flag as a **critical gap**.

---

## Step 3 — Evidence Rules

### MUST cite file:line

Every finding MUST cite a specific source location:

1. **Plan document findings:** cite the exact sentence from plan.md.
2. **Code findings:** cite file:line (e.g., `src/services/user_service.rb:78`).
3. **Adversarial review Recommendation:** MUST name the specific finding location
   (e.g., "the unbounded retry at queue.ts:78").

### Evidence quality spectrum

- **Confirmed:** file:line verified by reading the code.
- **Inferred:** pattern detected by grep/scan, not verified by reading.
  Mark with 🟡 and state what would confirm.
- **Degraded:** codegraph unavailable, grep-based search. Mark with 🟡
  "source: grep, may miss dynamic dispatch."

### Suppression rule

- "Looks fine" is NOT a finding — it is a skipped evaluation.
- Confidence < 5 → suppress to appendix only.
- Confidence 1-2 → suppress entirely (from checklist merge rules).

---

## Step 4 — Finding Format Specifications

and existing template display format.

### JSON finding schema (checklist subagent output)

```json
{
  "severity": "CRITICAL|INFORMATIONAL",
  "confidence": 7,
  "path": "src/services/user.rb",
  "line": 42,
  "category": "N+1 query",
  "summary": "Unscoped eager-load in UserService.list",
  "fix": "Add .includes(:posts) before the map",
  "fingerprint": "src/services/user.rb:42:N+1 query",
  "checklist": "performance",
  "evidence": "The map call at line 47 triggers N queries",
  "test_stub": "it 'does not emit N queries' do ... end"
}
```

Required: severity, confidence, path, category, summary, checklist.
Optional: line, fix, fingerprint, evidence, test_stub.

### Display format

```
[SEVERITY] (confidence: N/10, checklist: name) path:line — summary
  Fix: recommended fix
  [If MULTI-CHECKLIST CONFIRMED: show confirmation note]
```

For findings from the 8-dimension audit (Step 2):
```
[SEVERITY] (confidence: N/10) <dimension> — <description>
Plan: "<exact sentence>" | Code: `file:line`
```

### Fingerprint format

`{path}:{line}:{category}` when line is present, or `{path}:{category}` when
line is absent. Used for deduplication across checklists and cross-review
suppression.

---

## Step 5 — Verdict Gate

**BLOCKING: You MUST pass this gate before writing the verdict file.**

- [ ] ALL 6 dimensions ticked → proceed
- [ ] Failure Modes table present AND complete → proceed
- [ ] Data Flow ASCII diagram present when the plan introduces a non-trivial flow → proceed
- [ ] Any required box unticked → go back, complete the missing section, re-check
- [ ] 0 findings across all dimensions → verdict = **PASS**
- [ ] Findings exist, all with confidence >= 5 → verdict = **FAIL**
- [ ] Failure Modes table empty for a new codepath → verdict = **FAIL** (forced)
- [ ] Complexity-brake (⑥) FAIL → verdict = **FAIL**, route back to /plan — NOT waivable
- [ ] Confidence < 5 findings properly suppressed to appendix

**Verdict logic:**
- **PASS**: the plan is technically sound enough to proceed.
- **FAIL**: the plan has open technical issues. A confirmed design hole routes back to /plan
  (supersede).
- **Proceed under accepted risk** (a specific technical finding the user knowingly accepts
  instead of fixing): the plan moves forward, but this is NOT a clean pass — the finding is real
  and unresolved. Log it as `status:"issues_found"` plus a `risk_accepted` block (who accepted,
  why, mitigations) so scenarios/implement and a later /review see it proceeded under protest,
  not clean.
  - This applies ONLY to a specific technical finding. An oversized slice (⑥ complexity brake)
    is a scope error, NOT a risk you can accept — it always FAILs back to /plan.
- This is a plan-stage review. Do not run post-implementation review machinery here.

If the gate fails: go back to the unchecked dimension, evaluate it, return here.
Max 2 retries. After 2 retries with unresolved gaps → FAIL with note
"dimension(s) unevaluated".

### Mandatory outputs (regardless of findings)

- **NOT in scope**: work considered and explicitly deferred, with one-line
  rationale per item.
- **What already exists**: existing code/flows that already partially solve
  sub-problems.

---

## Step 6 — Write the eng-review file

Get the filename:
```bash
bun ${CLAUDE_PLUGIN_ROOT}/bin/journal.ts name eng-review
```
→ e.g. `eng-review-20260101-120000.md`.
- name fails → STOP "couldn't mint a review filename." Never hand-pick a
  timestamp — a guessed/duplicate stamp breaks "latest timestamp wins" for
  every downstream reader.
- Write fails (perm/disk) → report it and STOP. Do NOT run the status register:
  with no artifact on disk you must not claim eng-review ran.

Write your verdict file under THAT name in the plan folder (Write — a fresh
file; plan.md is never touched). Re-reviews ADD a new timestamped file, never
overwrite — consumers read the latest.

### Verdict file format

The `VERDICT:` line MUST be top-anchored. `NO UNRESOLVED DECISIONS` MUST be the
final non-whitespace line.

```markdown
# Eng Review — <plan-id>

## Review Report
| Review | Status | Findings |
|--------|--------|----------|
| Eng Review | PASS | N |
| Eng Review | FAIL | N |

VERDICT: PASS | FAIL

### Implementation Contract
- Inputs: <...>
- Outputs: <...>
- State read/changed: <...>
- Error returns: <each error path → what it returns>
- Data shape: <...>
- API/interface contract: <... or "none">

### Findings
| 维度 | plan.md 原句 / 代码位置 | 严重度 | 处置 |
|------|---------------------------|--------|------|

### Failure Modes
| CODE PATH | WHAT CAN GO WRONG | EXCEPTION CLASS | RESCUED? | RESCUE ACTION | USER SEES | TEST? |
|-----------|-------------------|-----------------|----------|---------------|-----------|-------|

### Data Flow
(ASCII flow diagram)
(Edge-case table)

### Dimension Assessment
- ① Implementation contract: <summary>
- ② How-to-build + reuse: <summary>
- ③ Dependencies & unknowns: <resolved / spike / deferred / blocking-unresolved>
- ④ Impact & failure modes: <summary>
- ⑤ Test strategy: <summary>
- ⑥ Complexity brake: <within bounds | too big → back to /plan>

### NOT in scope
- ...

### What already exists
- ...

NO UNRESOLVED DECISIONS
```

The review Report table has exactly ONE row (this review). The Verdict line is
top-anchored. `NO UNRESOLVED DECISIONS` is the file's very last line.

**Unresolved-decisions status (MANDATORY):**
The report's final non-whitespace line MUST be exactly:
- `NO UNRESOLVED DECISIONS` (unbolded), OR
- A `**UNRESOLVED DECISIONS:**` header + one bullet per open item (last bullet
  = final line; add `+ N unresolved from prior reviews` only when N > 0).

---

## Review Status

After the verdict is written, read the decision ledger and print the status table:

`bun ${CLAUDE_PLUGIN_ROOT}/bin/journal.ts status <plan-dir>`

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

**Verdict logic** (SF ends at /review's done-marker — there is no /ship):
- **DONE** — the latest `review` entry is "clean" (within 7 days). This is the same ledger
  record /plan reads to detect closure. (The `review-*.md` written alongside on APPROVE is the
  human-readable report of the same verdict, not the state signal.)
- **IN PROGRESS** — no clean `review` entry yet. Show what the plan still needs: plan-review
  is the always-on plan gate, eng-review joins it when the code signal is true, and `review`
  is the post-implementation pass that closes the requirement.
- **OPEN ISSUES** — the latest `review` entry is "issues_found" (BLOCKED): the code was
  reviewed but unresolved findings remain, so the requirement is not closed.

**Staleness:** for an entry whose stored `commit` differs from current HEAD, run
`git rev-list --count <stored-commit>..HEAD` and note "may be stale — N commits since
review". All entries at HEAD → no staleness note.

### Persist decision

After writing the verdict file, log the machine record (the machine counterpart of the
.md, which is for humans):

`bun ${CLAUDE_PLUGIN_ROOT}/bin/journal.ts log <plan-dir> '<json>'`

The JSON record:
- `type` = plan-review | eng-review | review
  - `autoplan` is NOT a log type. /autoplan writes child review records with `via:"autoplan"`.
- `status` = clean (no blocking findings) | issues_found (blocking findings remain)
- Optional, mirroring the md report so the jsonl is a real machine counterpart of it:
  - `issues_found` (number), `critical_gaps` (number), `unresolved` (number)
  - `commit` (current HEAD short sha — `git rev-parse --short HEAD`, for staleness detection)
  - `via` (who ran it — e.g. "autoplan" when dispatched; omit when run standalone)
  - `findings` (array of per-finding action records for cross-review dedup):
    - `fingerprint` = stable `path:line:category`
    - `action` = skipped | fixed | auto-fixed
    - `file` = repo-relative file path
  - `risk_accepted` (object; present only when the user knowingly accepted a specific technical
    finding instead of fixing it): `{by, reason, mitigations}`. The `status` stays
    `issues_found` (the finding is real and unresolved); this block records that it proceeds
    under protest, so downstream sees an accepted risk, not a clean pass. Never attach it to an
    oversized-slice verdict — that is a scope error, not a waivable risk.
  - Review-specific (for `type:"review"` only; dashboard and cross-review-dedup consume these):
    - `critical` (number), `informational` (number), `quality_score` (number)
    - `checklists` (object of `name → {dispatched:bool, findings?:number, critical?:number, informational?:number}`)

Examples:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/journal.ts log <plan-dir> '{"type":"review","status":"clean","issues_found":0,"critical_gaps":0,"commit":"a1b2c3d"}'`
`bun ${CLAUDE_PLUGIN_ROOT}/bin/journal.ts log <plan-dir> '{"type":"plan-review","status":"clean","issues_found":0,"via":"autoplan","commit":"a1b2c3d"}'`
`bun ${CLAUDE_PLUGIN_ROOT}/bin/journal.ts log <plan-dir> '{"type":"review","status":"issues_found","issues_found":1,"commit":"a1b2c3d","findings":[{"fingerprint":"src/app.ts:42:correctness","action":"skipped","file":"src/app.ts"}]}'`
`bun ${CLAUDE_PLUGIN_ROOT}/bin/journal.ts log <plan-dir> '{"type":"review","status":"clean","issues_found":0,"critical":0,"informational":0,"quality_score":9,"checklists":{"testing":{"dispatched":true,"findings":0}},"commit":"a1b2c3d"}'`

Only `skipped` findings are used to suppress future repeats. `fixed` and `auto-fixed` are
logged for auditability but MUST be re-checkable in later reviews.

Decide `status` directly from the findings — there is NO PASS/FAIL verdict enum to map. The
md's human "VERDICT:" line is prose for readers; this jsonl `status` is the machine truth.

MUST retry once if the log command fails. Still failing after retry → STOP and tell the user the
verdict is NOT recorded. Downstream skills read this ledger record (not the .md) to decide whether
the review ran — an unlogged verdict means scenarios/implement would proceed as if this review
never happened. The .md alone does not close it; surface the failure loudly so the record can be
re-logged before anyone moves on.

## Exit

- Findings presented to the user via AskUserQuestion → verdict assigned → the
  eng-review file written.
- Dispatched by /autoplan: just return; autoplan reads the latest eng-review file.

## Next Steps (suggest + stop — never auto-invoke)

Before presenting, read the output preference:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/config.ts get explain_level` → `default` | `terse`
(terse = trim the prose to the bare options).

Read the change scope once: `bun ${CLAUDE_PLUGIN_ROOT}/bin/diff-scope.ts`
→ `{stacks, scopes, diffLines, testFw}`. Treat `backend` or `frontend` in
`scopes` as the code path; otherwise use the non-code path. `stacks` is project
context, not proof this diff changed code. Present the matching options via
AskUserQuestion, then STOP and let the user pick. Do NOT run the next skill yourself.

This applies only when the user ran eng-review STANDALONE. When /autoplan dispatched
you, it owns the hand-off — just write your verdict file and return.

Standalone, by latest Verdict:
- **FAIL** → 1) Back to /plan (supersede — a new plan replaces this one; the frozen
  plan.md is never edited) · 2) Re-review after the plan is narrowed.
- **PASS (code path)** → 1) /autoplan — summarize plan-review + eng-review together
  (recommended) · 2) /scenarios — write the behaviour spec · 3) /plan-review — add the
  foundational review if not yet run · 4) Re-review if still unsure.

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/learnings.ts log <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
