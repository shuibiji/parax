---
name: scenarios
description: |
  Write behavior scenarios (BDD/Gherkin) for the whole requirement, consuming
  the frozen plan.md and the autoplan review. One requirement = one
  scenarios.md file with four fixed behaviour groups. The file IS the
  acceptance standard for this requirement.
  Use when asked to "write test scenarios", "case design", "BDD scenarios".
allowed-tools:
  - Bash
  - Read
  - Write
  - Edit
  - Agent
  - AskUserQuestion
triggers:
  - write test scenarios
  - case design
  - 用例设计 / 场景生成
preamble-tier: 2
metadata:
  sf-type: pipeline
  sf-module: scenarios
  version: "3.0.0"
---

<!-- PREAMBLE (tier 2) -->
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
<!-- /PREAMBLE -->

Consume plan.md + autoplan.md and write scenarios.md — a single file with
four fixed behaviour groups (Happy Path / Boundary / Failure / Invalid Input)
as the acceptance standard for this requirement.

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

2. **Software-only check.** Scenarios are written for software changes only.
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/diff-scope.ts` → `{stacks, scopes, ...}`.
   - no `backend` or `frontend` in scopes → STOP. "No code changes detected —
     scenarios are skipped; acceptance is traced to deliverable sections."
   - Otherwise → proceed. `stacks` is project context, not proof this diff changed code.
   - diff-scope errors / empty → default to proceed (the requirement reached scenarios,
     so code is almost certainly in play).

3. **Gate the plan doc.** `bun ${CLAUDE_PLUGIN_ROOT}/bin/plan.ts validate <plan.md> <slug>`
   — confirm plan.md exists and is structurally valid before building scenarios from it.
   exit ≠ 0 → BLOCKED, point back to /plan.

4. **Load prior learnings.**
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/learnings.ts search <slug> scenarios`

## Step 1 — Gate

The plan must have a passing machine review gate. The gate reads the project
`<branch>-reviews.jsonl` ledger and requires the latest `plan-review` record for
this plan to have `status:"clean"`. Human files (`autoplan-*`, `plan-review-*`)
are evidence to read, but their existence alone does not open the gate.
eng-review is a technical supplement — it does NOT open the gate on its own.

`bun ${CLAUDE_PLUGIN_ROOT}/bin/phase-gate.ts scenarios <slug> <req>`
- exit 0 → PASS. Proceed.
- exit 1 → not reviewed / not passed. "Run /autoplan (or at least /plan-review) first."
- exit 2 → invalid input or damaged machine ledger; report the reason and stop.

---

## Step 2 — Read inputs

1. **plan.md**(always). Read every section — this is the primary source:
   - `## Problem Statement` → Happy Path scenarios
   - `## Premises` → one verification scenario per confirmed premise
   - `## Constraints` → reverse/denial scenarios (red lines that must hold)
   - `## Narrowest Wedge` → scope boundary (what's in-scope for this round)
   - `## Risks & Drawbacks` → Failure / edge-case scenarios

2. **Review findings**(script — no guessing). Run
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/reviews.ts status <reqDir>`.
   It reads the machine ledger and returns the latest record per review type:
   ```json
   {"reviewed":true,"primarySource":"plan-review","decisions":[{"type":"plan-review","status":"clean","via":"autoplan","issues_found":0,"ts":"2026-01-01T12:00:00.000Z"}]}
   ```
   - `primarySource="plan-review"` and status `clean` → read the latest `plan-review-*` file for Findings + Premise Gate.
   - If an `eng-review` decision exists → read the latest `eng-review-*` file for technical findings + NOT in scope + What already exists.
   - If `via:"autoplan"` is present → autoplan approved and wrote the child review record; you may also read the latest `autoplan-*` summary for Concerns + Cross-Model.
   - `reviewed=false` → warn: "No review has been run on this design. Scenarios
     from the design alone may miss edge cases and failure modes. Continue anyway?"
     If the user says proceed → use plan.md only.

---

## Step 3 — Write scenarios.md

Write `scenarios.md` in the plan folder. The file has exactly FOUR
`##` sections, always present (write "none" if a section has no scenarios).

Write fails (perm/disk) → report and STOP; do not proceed to coverage / validate / the
status register — no acceptance file means scenarios did not run.

**Structure rules:**
- Skeleton (section headings / Given / When / Then / `### S<n>`) is ENGLISH, fixed.
- Scenario titles and Gherkin body follow the conversation language.
- Every `###` block is one scenario with at least Given + When + Then.
- Every Then MUST be verifiable ("returns HTTP 429", NOT "rate limiting works").
- Shared behaviour across sections does NOT get copied — use the first occurrence.

```markdown
# Scenarios — <plan-id>

## Happy Path
### S1: <场景标题>
Given <前置状态>
When <触发动作>
Then <可判定结果>

## Boundary
### S2: <场景标题>
Given ...
When ...
Then ...

## Failure
### S3: <场景标题>
Given ...
When ...
Then ...

## Invalid Input
### S4: <场景标题>
Given ...
When ...
Then ...
```

---

## Step 4 — Coverage check

1. **Get counts (script).**
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/scenarios.ts coverage <plan.md> <scenarios.md>` → JSON:
   `{"premises":{"confirmed":N,"revised":N,"rejected":N,"total":N},"constraints":N,"scenarios":{"happyPath":N,...}}`
   This is your baseline — confirmed premises + constraints tell you what must be covered.

2. **Walk through each premise and constraint.** Use the script counts as a checklist
   so you don't skip any:
   - Every confirmed premise → at least one scenario exercises it
   - Every constraint (red line) → at least one scenario asserts it holds
   - A scenario that maps to NO premise/constraint → superfluous, remove it
   - A premise/constraint with NO scenario → gap, add one
   Gap noted at end of file (no `> Traces:` header).

---

## Step 5 — Validate + adversarial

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

1. **Validate structure.**
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/scenarios.ts validate <req-dir>/scenarios.md`
   (exit 0 = structure valid; exit 1 = errors printed as JSON — fix before moving on).

2. **Web-verify the scenarios** (external evidence, BEFORE the adversarial review so its
   findings feed the challenge):

   **Web-verify the standard test scenarios for this kind of feature** (software/mixed only; skipped for document projects).

Run BEFORE the adversarial review so its findings become ammunition for the challenge:
1. Privacy gate (ask first): "Search with generalized terms only — no project name, no
   internal identifiers?" Decline → skip, mark 🟡 "web-verify skipped — privacy".
2. One targeted search (native WebSearch), at most one: "<feature type> test cases edge cases" / "<feature> scenarios to test".
   The question to answer: What edge cases / failure modes does the industry routinely test for this kind of feature that these scenarios miss?
3. Found precedent / counter-evidence → record it as a finding WITH its source URL.
4. Found NOTHING → that is itself a signal: mark 🟡 "no precedent found — possibly novel
   or niche; flag for the user to confirm it is intended, not a guess".
5. Search fails / WebSearch unavailable / internal-only system with no public prior art →
   degrade, mark 🟡 "web-verify unavailable", do NOT block.

   Any standard edge case / failure mode the industry tests but these scenarios miss →
   add the missing scenario block.

3. **Adversarial review** (dual-voice): probe with
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/codex.ts probe` (exit 0 = available). If available, pipe the
   scenarios as the prompt to `bun ${CLAUDE_PLUGIN_ROOT}/bin/codex.ts run challenge` and pair
   its read with your own Claude read. Codex unavailable (exit != 0) → single-voice, do not
   block.
   Check, with both voices:
   - Does every Then make a testable claim? ("returns HTTP 410" vs. "works")
   - Does every scenario faithfully express a requirement from the plan doc?
   - Are there gaps a fresh reader would spot?
   - Scenario-level finding (the scenario is wrong) → fix the block in place.
   - Design-level finding (the design itself has a hole) → do NOT write a review file
     yourself. Ask the user, then send the problem back to whoever reviewed this
     requirement to RE-REVIEW (autoplan if it ran; otherwise the relevant
     plan-review / eng-review). The re-review reads three things together — plan.md
     (frozen) + the latest prior review of that type + this new problem — and writes
     a NEW timestamped file (`<type>-<dt>.md`, never overwriting the old). Then
     re-read via `reviews.ts status`, re-generate only the affected scenario blocks,
     and re-run `scenarios.ts validate`. plan.md stays frozen throughout.
     ≤3 cycles; still unresolved → back to /plan (supersede) for a real redesign.

4. **After adversarial review passes**, append a Reviewed-by line to the file:
   `Reviewed-by: codex` or `Reviewed-by: claude-fallback` (never both).

---

## Step 5.5 — Completion Gate

**Copy this checklist into your response and tick each box.** You MUST NOT exit with any box
unticked — an unticked box means scenarios.md is not yet the acceptance standard.

```
Scenarios completion — <plan-id>
- [ ] All four behaviour groups present (Happy Path / Boundary / Failure / Invalid Input), each with scenarios or an explicit "none"
- [ ] Every Then makes a verifiable claim (no "works" / "is correct")
- [ ] Every Success Criterion in plan.md traces to at least one scenario
- [ ] `scenarios.ts validate` exited 0
- [ ] Coverage walk-through done: every confirmed premise + constraint traced to at least one scenario (LLM judge, `scenarios.ts coverage` provides the counts as baseline)
- [ ] Adversarial review passed; Reviewed-by line appended
```

Any box unticked → go back and complete it. You MUST NOT proceed to exit until all are ticked.

---

## Step 6 — Exit

scenarios.md is validated and adversarially reviewed. It is the acceptance standard
for this requirement. Ready for implementation.

## Next Steps (suggest + stop — never auto-invoke)

Before presenting, read the output preference:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/config.ts get explain_level` → `default` | `terse`
(terse = trim the prose to the bare options).

Read the change scope once: `bun ${CLAUDE_PLUGIN_ROOT}/bin/diff-scope.ts`
→ `{stacks, scopes, diffLines, testFw}`. Treat `backend` or `frontend` in
`scopes` as the code path; otherwise use the non-code path. `stacks` is project
context, not proof this diff changed code. Present the matching options via
AskUserQuestion, then STOP and let the user pick. Do NOT run the next skill yourself.

scenarios only runs for the code path — a non-code change stopped at Step 0.2 — so there
is a single option set, regardless of the scope read above.

scenarios.md is the acceptance standard. Offer:
- 1) /implement — build it against these scenarios (recommended)
- 2) Revise scenarios — re-run /scenarios to regenerate (this OVERWRITES scenarios.md)
- 3) Not now — leave it; the frozen plan + scenarios.md just wait.

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/learnings.ts log <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
