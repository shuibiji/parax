---
name: autoplan
description: |
  Review orchestrator, second pipeline phase. Reads the frozen plan.md in
  the plan folder, dispatches sub-reviews (plan-review always;
  eng-review when code), then reads their verdict files and writes the
  summary report to autoplan.md and logs approved sub-review records.
  Use when asked to "review the plan", "autoplan".
allowed-tools:
  - Bash
  - Read
  - Write
  - Edit
  - Agent
  - AskUserQuestion
triggers:
  - review the plan
  - autoplan
  - 计划评审
preamble-tier: 3
metadata:
  sf-type: pipeline
  sf-module: autoplan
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

Review the frozen plan.md and write a summary report. plan.md stays
frozen and read-only. Each sub-review writes its own timestamped verdict file
(`plan-review-<dt>.md` / `eng-review-<dt>.md`); autoplan reads the latest of each
and composes the summary with a Review Report table into `autoplan-<dt>.md`.
Re-reviews add new timestamped files, never overwrite — consumers read the latest.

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
   - exit ≠ 0 → BLOCKED. Stop. Point back to /plan.

3. **Read the plan doc** in full.

4. **Load prior learnings.**
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/learnings.ts search <slug> autoplan`

---

## Step 1 — Project routing (script decisions, not LLM guesses)

1. **Code in play?**
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/diff-scope.ts` → `{stacks, scopes, ...}`.
   - `backend` or `frontend` in scopes → code is in play → dispatch plan-review AND eng-review.
   - Otherwise → dispatch plan-review only (no code to engineer-review). `stacks` is project context, not proof this diff changed code.
   - diff-scope errors / empty → default to BOTH (an extra eng-review is harmless).

2. **Dual-voice.**
   Each reviewer gets a second read from Codex: probe with
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/codex.ts probe` (exit 0 = available).
   - codex available → each reviewer runs twice (Claude subagent + codex voice).
   - codex unavailable (exit != 0) → single-voice. Does NOT block.

---

## Step 2 — Dispatch reviewers (Agent tool, parallel)

Each reviewer writes its OWN verdict file under a timestamped name
(`<type>-<dt>.md` via `reviews.ts name`). They run in parallel — they do not
depend on each other.

**Claude voice:**

- Agent: "You are /plan-review. Run the seven-dimension checklist against the
  plan doc at `<plan.md path>`. **Write your verdict file** (filename from
  `reviews.ts name plan-review`) in the plan folder with the Verdict line,
  Premise Gate, Findings table, and `NO UNRESOLVED DECISIONS` as the final line.
  Follow the template in your skill file exactly."

- Agent (only if type is software/mixed): "You are /eng-review. Run the eight-dimension
  checklist against the plan doc and codebase at `<plan.md path>`.
  **Write your verdict file** (filename from `reviews.ts name eng-review`) in the
  plan folder with the Verdict line, Findings table, NOT in scope, What
  already exists, and `NO UNRESOLVED DECISIONS` as the final line. Follow the
  template in your skill file exactly."

**Both Agent prompts MUST also say:** "You are dispatched by /autoplan — write your
verdict file ONLY, then return; the verdict file is your whole output."

**Codex voice:**

- Get Codex's read: pipe the same review prompt to
  `bun ${CLAUDE_PLUGIN_ROOT}/bin/codex.ts run consult` (probe first with
  `bun ${CLAUDE_PLUGIN_ROOT}/bin/codex.ts probe`). It returns codex's verbatim read, or the
  probe reports unavailable → degrade to single-voice. Mark the voice source in the
  Cross-Model section.

**Exception handling:**

- Reviewer crash or timeout → retry once. Still failing → mark that
  voice as unavailable, proceed with the remaining voice(s).
- Both voices for a reviewer fail → that reviewer's verdict file is not written;
  the Review Report row for that review marks "reviewer unavailable."

---

## Step 3 — Synthesize (LLM judgment)

You now have up to two verdict files (plan-review.md, eng-review.md).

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

### 3.1 Read the sub-reviews' verdict files (no guessing)

The dispatched subagents wrote their verdict files (`plan-review-*.md`, `eng-review-*.md` —
the most recent of each) but did NOT log to reviews.jsonl — that is your job in Step 5.1.
So read the FILES here; `reviews.ts status` is still empty for these reviews.

For each verdict file, read its top `VERDICT:` line and its Findings section to:
- Extract Premise Gate counts (plan-review only)
- Collect NOT in scope / What already exists (eng-review only)
- Count findings (issues_found, critical_gaps) — you need these for the jsonl records in Step 5.1
- Extract per-finding action records when the sub-review report marks a finding skipped/fixed/auto-fixed; each needs `fingerprint`, `action`, and `file` for reviews.jsonl
- Identify any disagreements between voices

If a verdict file is missing, or its `VERDICT:` line is missing/garbled, that reviewer's
output is unusable: mark its Report row "malformed — reviewer error" and do NOT let the
summary claim clean while any review that ran is unparseable.

### 3.2 Premise gate (hard rule)

Count the plan doc's premises confirmed during plan-review:
- ≥1 confirmed → gate passes.
- 0 confirmed → Verdict is forced to FAIL. This is not a judgment call —
  a design with zero confirmed premises cannot proceed.

### 3.3 Cross-Model (equal dual-voice check)

Both voices have EQUAL weight — this is not a "second opinion". Run the cross-model check:

Build a consensus table per phase:

\`\`\`
DUAL VOICES — CONSENSUS TABLE:
═══════════════════════════════════════════════════════════════
  Dimension                    Claude  Codex  Consensus
  ──────────────────────────── ─────── ─────── ─────────
  1. Premises valid?           ✓       ✓      CONFIRMED
  2. Scope correct?            ✓       ✗      DISAGREE
  ...
═══════════════════════════════════════════════════════════════
\`\`\`

**Degradation matrix.** Only one voice ran → tag its source:
- Both ran → \`source: "codex+subagent"\`
- Codex only → \`source: "codex-only"\`
- Subagent only → \`source: "subagent-only"\`
- Neither → \`source: "unavailable"\`

For each DISAGREE, present both views in the Cross-Model section via AskUserQuestion.
DISAGREE items that both models consider a scope risk become a USER CHALLENGE — the user
must explicitly decide.

### 3.4 Pre-gate checklist

**Copy this checklist. Max 2 retries. MUST NOT proceed with any unticked.**

- [ ] plan-review verdict file present; its Verdict line + findings readable
- [ ] eng-review verdict file present and readable (or document-only, note "skipped")
- [ ] Premise Gate counts recorded (>=1 confirmed → pass; 0 → forced FAIL)
- [ ] Review Report table has one row per review (plan-review required, eng-review if code)
- [ ] Cross-Model section present (or "none" with reason if single voice / not run)
- [ ] autoplan summary file ready to write with top-anchored Verdict
- [ ] `NO UNRESOLVED DECISIONS` will be the final line

Any item unchecked → fix, re-check. Max 2 retries. After 2 retries → FAIL with note "pre-gate incomplete".

### 3.5 Compose the autoplan summary

Get the filename: `bun ${CLAUDE_PLUGIN_ROOT}/bin/reviews.ts name autoplan`
→ e.g. `autoplan-20260101-120000.md`.
- name fails → STOP "couldn't mint a summary filename." Never hand-pick a timestamp.
- Write fails (perm/disk) → report and STOP; do NOT run the status register (3.5).

Write the summary under THAT name in the plan folder (Write — a fresh file;
plan.md is never touched). A re-synthesis ADDS a new timestamped file, never overwrites —
the gate reads the latest.
The `VERDICT:` line MUST be top-anchored — it is the human-readable synthesis. autoplan
writes NO machine record under its own type. The dispatched plan-review / eng-review
subagents write verdict files ONLY while autoplan is still deciding; after the user approves,
autoplan logs their machine records with `via:"autoplan"` in Step 5.1. That is what
phase-gate reads.

```markdown
# Autoplan — <plan-id>

## Review Report
| Review | Status | Findings | Detail |
|--------|--------|----------|--------|
| {Review} | {PASS\|PASS_WITH_CONCERNS\|FAIL} | {N} | {the plan-review-* / eng-review-* file} |
| {Review} | {PASS\|FAIL} | {N} | {the plan-review-* / eng-review-* file} |

VERDICT: PASS | PASS_WITH_CONCERNS | FAIL

### Premise Gate
- confirmed N · revised N · rejected N

### Cross-Model
- {Codex agrees with Claude on dimension X / "none — single voice" / "none — second opinion not run"}

NO UNRESOLVED DECISIONS
```

The Review Report table has one row per review that ran. The Detail column
points to the verdict file that holds the full findings. `VERDICT:` is
top-anchored. `NO UNRESOLVED DECISIONS` is the very last line.

## Step 4 — Pre-gate checklist (confirm before asking the user)

Before presenting the final gate, verify every item. Missing items → go
back and produce them. Max 2 retries.

- [ ] the plan-review file written, readable, AND its top-anchored Verdict parses
- [ ] the eng-review file written, readable, AND its Verdict parses (or type=document, skipped with note)
- [ ] Premise gate counts are recorded
- [ ] Review Report table has one row per review
- [ ] Cross-Model section present (or "none" with reason)
- [ ] the autoplan summary file written with top-anchored Verdict line
- [ ] `NO UNRESOLVED DECISIONS` is the final non-whitespace line

---

## Step 5 — Final approval gate (user decides)

Present the summary to the user via AskUserQuestion:

- Verdict recommendation: PASS / PASS_WITH_CONCERNS / FAIL
- Number of HIGH / MEDIUM / LOW findings per review
- Any disagreements between voices that the user resolved
- Premise gate status

Options:
- **A) Approve** — the verdict is final. autoplan.md now carries the review.
- **B) Approve with changes** — user specifies what to change; update and re-present.
- **C) Revise the design** — back to /plan. Use the supersede route.
- **D) Reject** — design is fundamentally unsound. Scrap it and start over in /plan.

### 5.1 Persist the sub-reviews' decisions (A or B only)

The dispatched plan-review / eng-review subagents wrote their verdict files ONLY — they did
NOT log to reviews.jsonl (that was your job as orchestrator). On **A** or **B (after the
update)**, log each review that ran, reading its status from its verdict file's findings and
tagging `via:"autoplan"`:

```
bun ${CLAUDE_PLUGIN_ROOT}/bin/reviews.ts log <plan-dir> '{"type":"plan-review","status":"clean|issues_found","issues_found":N,"unresolved":N,"via":"autoplan","commit":"<short-sha>","findings":[{"fingerprint":"plan.md:Premises:scope","action":"skipped|fixed|auto-fixed","file":"plan.md"}]}'
bun ${CLAUDE_PLUGIN_ROOT}/bin/reviews.ts log <plan-dir> '{"type":"eng-review","status":"clean|issues_found","issues_found":N,"critical_gaps":N,"via":"autoplan","commit":"<short-sha>","findings":[{"fingerprint":"src/app.ts:42:correctness","action":"skipped|fixed|auto-fixed","file":"src/app.ts"}]}'
```

(eng-review line only if it ran.) autoplan writes NO record under its own name — phase-gate
reads these sub-review entries. On **C / D**, log nothing (gate stays closed — the design goes
back to /plan).

### 5.2 Persist the dual-voice audit log (A or B only, after 5.1)

After logging the sub-review decisions, log one audit entry per phase that ran dual voices.
This is forensic data for cross-model consensus analysis — no consumer gates on it.

\`\`\`
bun \${CLAUDE_PLUGIN_ROOT}/bin/reviews.ts log <plan-dir> '{"type":"autoplan-voices","status":"autoplan-voices","source":"codex+subagent|codex-only|subagent-only|unavailable","phase":"plan-review","via":"autoplan","consensus_confirmed":N,"consensus_disagree":N,"commit":"<short-sha>"}'
bun \${CLAUDE_PLUGIN_ROOT}/bin/reviews.ts log <plan-dir> '{"type":"autoplan-voices","status":"autoplan-voices","source":"codex+subagent|codex-only|subagent-only|unavailable","phase":"eng-review","via":"autoplan","consensus_confirmed":N,"consensus_disagree":N,"commit":"<short-sha>"}'
\`\`\`

\`source\` = which voice(s) actually ran per the degradation matrix.
\`consensus_confirmed\` / \`consensus_disagree\` = counts from the consensus table.
These entries are audit-trail-only — they do NOT appear in the dashboard and are
not checked by any consumer.

---

## Exit

## Next Steps (suggest + stop — never auto-invoke)

Before presenting, read the output preference:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/config.ts get explain_level` → `default` | `terse`
(terse = trim the prose to the bare options).

Read the change scope once: `bun ${CLAUDE_PLUGIN_ROOT}/bin/diff-scope.ts`
→ `{stacks, scopes, diffLines, testFw}`. Treat `backend` or `frontend` in
`scopes` as the code path; otherwise use the non-code path. `stacks` is project
context, not proof this diff changed code. Present the matching options via
AskUserQuestion, then STOP and let the user pick. Do NOT run the next skill yourself.

By the summary Verdict:
- **FAIL** (any type) → Back to /plan (supersede — a fresh plan replaces this
  one; the frozen plan.md is never edited).
- **PASS / PASS_WITH_CONCERNS, code path** → 1) /scenarios — write the behavior
  spec (recommended) · 2) /implement — build it directly · 3) Re-review if still unsure
  (/autoplan or /plan-review + /eng-review — adds a new timestamped review file).
- **PASS / PASS_WITH_CONCERNS, non-code path** → 1) /implement — produce the deliverable,
  scenarios skipped (recommended) · 2) Re-review · 3) Back to /plan (supersede).

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/learnings.ts log <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.

### Outside Voice (codex)

Optional second opinion: `bun ${CLAUDE_PLUGIN_ROOT}/bin/codex.ts run review`
(prompt = summary of findings above). Codex unavailable → skip, note "single voice".
