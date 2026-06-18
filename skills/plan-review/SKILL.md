---
name: plan-review
description: |
  Sub-review of a plan doc's approach/premises/scope/alternatives/
  consistency/wording, before building. Always runs (code or not). Writes
  plan-review.md to the plan folder — its own verdict file that
  autoplan reads to build the summary report.
  Use when asked to "review the approach", "critique the plan".
allowed-tools:
  - Bash
  - Read
  - Write
  - AskUserQuestion
triggers:
  - review the approach
  - plan review
  - 方案评审
preamble-tier: 2
metadata:
  sf-type: pipeline
  sf-module: plan-review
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
   - an `autoplan-<dt>.md` / `plan-review-<dt>.md` with `Verdict: PASS` (or PASS_WITH_CONCERNS) → reviewed; /scenarios or /implement ready.
   - `scenarios.md` → behaviour spec written; /implement ready.
   - `[<plan-id>]` commits on the branch (`git log --grep`) → implementation under way.
   - a `review-<dt>.md` file → reviewed and closed (done).
<!-- /PREAMBLE -->

Review the plan doc's approach and write plan-review.md — a verdict file
following gstack's report format. Every finding must cite a specific sentence
from the plan doc. The file is the authority; autoplan reads it to build the
summary table.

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

3. **Check the diff scope.** `bun ${CLAUDE_PLUGIN_ROOT}/bin/diff-scope.ts` → `{stacks, scopes, ...}`.
   This gates the code-context step below (probe only when code is in play).
   - scopes has `backend` / `frontend`, or stacks non-empty → code is in play, probe the codebase.
   - Otherwise → skip the codebase probe (no code to inspect).
   - diff-scope errors / empty → default to probe (over-probing is harmless).

4. **Read the plan doc** in full. This is the only artifact under review.

5. **Probe the codebase** (only if `type` is software/mixed; document → skip).
   Call `/codegraph` to check whether the proposed work already exists or is
   half-built — a key input to the Scope dimension. Unavailable → degrade to grep.

6. **Load prior learnings.**
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/learnings.ts search <slug> plan-review`
   └─ Match found → "Prior learning applied: [key] (conf N, date)."

---

## Seven dimensions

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

For each dimension below, read the plan doc's relevant sections. If you find
an issue, present it via AskUserQuestion using the format above. Every finding
must quote the specific sentence from the plan doc that triggered it.

| # | Dimension | What to check |
|---|-----------|---------------|
| ① | Direction | Is this a real problem or a guessed one? Is there a simpler path to the same outcome? |
| ② | Premises | For every claim like "users need X" or "the system must Y" — is there evidence, or is it an assumption? |
| ③ | Scope | What are we doing AND what are we NOT doing? Are the boundaries written down explicitly? |
| ④ | Alternatives | Are the ≥2 approaches genuine alternatives, or is one a strawman listed just to meet the count? |
| ⑤ | Consistency | Do the problem statement and the chosen approach describe the same thing? Any contradictions? |
| ⑥ | Wording | Can every promise be verified? "Make it faster" is not verifiable. "From 2 hours to 5 minutes" is. (IEEE 29148) |
| ⑦ | Dream state | Ignoring today's constraints: what does the best outcome look like? How far are we from it? What would it take to get there? |

### Finding format

Every finding carries: **dimension name** / **exact quote from plan.md** /
**severity** (HIGH|MED|LOW) / **confidence** (1-10).

- Confidence < 5 → suppress. Do not report.
- Every dimension must produce at least "No findings" — silence = skipped.

### Mandatory outputs (regardless of findings)

- **NOT in scope**: work considered and explicitly deferred, with one-line rationale per item.
- **What already exists**: existing work / documents / code that already partially solve sub-problems.

---

## Step 6.5 — Web-verify (external evidence)

**Web-verify the approach's maturity and precedent** (software/mixed only; skipped for document projects).

Run BEFORE the adversarial review so its findings become ammunition for the challenge:
1. Privacy gate (ask first): "Search with generalized terms only — no project name, no
   internal identifiers?" Decline → skip, mark 🟡 "web-verify skipped — privacy".
2. One targeted search (native WebSearch), at most one: "<generalized approach> best practice 2026" / "<approach> known issues / pitfalls".
   The question to answer: Is this a mature, current way to do it, or a dated / fringe / made-up one? Does anyone do it this way? Is there a now-standard alternative the plan ignored?
3. Found precedent / counter-evidence → record it as a finding WITH its source URL.
4. Found NOTHING → that is itself a signal: mark 🟡 "no precedent found — possibly novel
   or niche; flag for the user to confirm it is intended, not a guess".
5. Search fails / WebSearch unavailable / internal-only system with no public prior art →
   degrade, mark 🟡 "web-verify unavailable", do NOT block.

Fold any precedent / counter-evidence into the Direction & Alternatives findings before
writing the verdict (e.g. "industry now uses X — plan chose dated Y without rationale").

---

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

### Persist decision

After writing the verdict file, log the result for machine reading by phase-gate:

`bun ${CLAUDE_PLUGIN_ROOT}/bin/decisions.ts log <plan-dir> <type> <status>`

Where:
- type = plan-review | eng-review | autoplan | review
- status = clean (PASS/APPROVE) | issues_found (FAIL/BLOCKED) | skipped (not applicable)

The log entry is what phase-gate reads — the .md file is for human reading only.
If the log command fails (e.g. directory missing), note it and continue — the log is
supplementary; the review file on disk is the authoritative record.

## Step 7 — Write the plan-review file

Get the filename: `bun ${CLAUDE_PLUGIN_ROOT}/bin/decisions.ts name plan-review`
→ e.g. `plan-review-20260101-120000.md`.
- name fails → STOP "couldn't mint a review filename." Never hand-pick a timestamp —
  a guessed/duplicate stamp breaks "latest timestamp wins" for every downstream reader.
- Write fails (perm/disk) → report it and STOP. Do NOT run the status register (Step 7.1):
  with no artifact on disk you must not claim plan-review ran.

Write your verdict file under THAT name in the plan folder (Write — a fresh file;
plan.md is never touched).
Re-reviews ADD a new timestamped file, never overwrite — the gate reads the latest.
The `Verdict:` line MUST be top-anchored (column 0, exactly one in the file).
`NO UNRESOLVED DECISIONS` MUST be the final non-whitespace line — a bolded variant
or trailing prose each FAIL the gate that consumes this file.

```markdown
# Plan Review — <plan-id>

## Review Report
| Review | Status | Findings |
|--------|--------|----------|
| Plan Review | PASS | N |
| Plan Review | PASS_WITH_CONCERNS | N |
| Plan Review | FAIL | N |

Verdict: PASS | PASS_WITH_CONCERNS | FAIL

### Premise Gate
- confirmed N · revised N · rejected N

### Findings
| 维度 | plan.md 原句 | 严重度 | 处置 |
|------|----------------|--------|------|

### NOT in scope
- ...

### What already exists
- ...

NO UNRESOLVED DECISIONS
```

The review Report table has exactly ONE row (this review). The Verdict line is
top-anchored. The Premise Gate counts are from the plan doc's Premises section
after this review's interrogation. Findings table lists every finding above
confidence-threshold, each with the dimension name, the exact plan doc quote,
severity, and the resolution. `NO UNRESOLVED DECISIONS` is the file's very last
line — no trailing content.

---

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

### Persist decision

After writing the verdict file, log the result for machine reading by phase-gate:

`bun ${CLAUDE_PLUGIN_ROOT}/bin/decisions.ts log <plan-dir> <type> <status>`

Where:
- type = plan-review | eng-review | autoplan | review
- status = clean (PASS/APPROVE) | issues_found (FAIL/BLOCKED) | skipped (not applicable)

The log entry is what phase-gate reads — the .md file is for human reading only.
If the log command fails (e.g. directory missing), note it and continue — the log is
supplementary; the review file on disk is the authoritative record.

## Completion

- Findings presented to user via AUQ → verdict assigned → the plan-review file written.
- Dispatched by /autoplan: just return; autoplan reads the latest plan-review file.

## Next Steps (suggest + stop — never auto-invoke)

Before presenting, read the output preference:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/config.ts get explain_level` → `default` | `terse`
(terse = trim the prose to the bare options).

Read the project type once: `bun ${CLAUDE_PLUGIN_ROOT}/bin/diff-scope.ts`
→ `{type: software|document|mixed, ...}`. Present the matching options via
AskUserQuestion, then STOP and let the user pick. Do NOT run the next skill yourself.

This applies only when the user ran this review STANDALONE. When /autoplan dispatched
you, it owns the hand-off — just write your verdict file and return.

Standalone, by latest Verdict:
- **FAIL** (any type) → 1) Back to /plan (supersede — a new plan that
  replaces this one; the frozen plan.md is never edited) · 2) Re-review.
- **PASS / PASS_WITH_CONCERNS, software / mixed** → 1) /autoplan — complete + summarize
  reviews (recommended) · 2) /eng-review — add the technical review if not run ·
  3) /scenarios — write the spec · 4) Re-review if still unsure.
- **PASS / PASS_WITH_CONCERNS, document** → 1) /implement — produce the deliverable
  (no scenarios) · 2) Re-review · 3) Back to /plan (supersede).

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/learnings.ts log <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.

### Outside Voice (codex)

Optional second opinion: `bun ${CLAUDE_PLUGIN_ROOT}/bin/codex.ts run review`
(prompt = summary of findings above). Codex unavailable → skip, note "single voice".
