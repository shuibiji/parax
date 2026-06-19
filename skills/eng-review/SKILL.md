---
name: eng-review
description: |
  Technical sub-review of a code-bearing design: architecture, existing-code
  reuse, failure modes, verification, performance, security. Runs only when
  the code signal is true (autoplan code-detect). Writes eng-review.md to the
  plan folder — its own verdict file that autoplan reads to build the summary
  report. Reviews the plan's technical soundness in four sections (architecture,
  code quality, tests, performance) plus an independent outside-voice challenge.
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

Technical review of a code-bearing plan, before any code is written. Writes
eng-review.md — its own verdict file that autoplan reads to build the summary.

**Scope:** eng-review assesses the PLAN DOCUMENT's technical soundness — the
architecture of the proposed approach, existing-code reuse, test strategy, and the
failure-mode / performance / security risks the plan must account for. It runs
before code exists, so there is no diff to review here: scope-drift detection, the
adversarial diff pass, and the specialist review army belong to /review (the code
phase), not to this plan-stage review. eng-review runs only when the code signal is
true (autoplan code-detect); a pure-doc requirement skips it.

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
   eng-review is for projects with code; no `backend`/`frontend` in scopes AND no stacks
   → there is no engineering to review, stop.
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

## Step 1 — Spec Review (plan-document quality gate)

## Spec Review — Adversarial Document Loop

Dispatch an independent reviewer subagent via the Agent tool. It has fresh context and cannot
see the brainstorming conversation — only the document. This gives genuine adversarial
independence. These dimensions assess the DOCUMENT itself, not the code.

### Five dimensions

1. **Completeness** — Are all requirements addressed? Missing edge cases?
2. **Consistency** — Do parts of the document agree? Contradictions?
3. **Clarity** — Could an engineer implement this without asking questions? Ambiguous language?
4. **Scope** — Does the document creep beyond the original problem? YAGNI violations?
5. **Feasibility** — Can this actually be built with the stated approach? Hidden complexity?

### Subagent output

A quality score (1-10), and either PASS or a numbered list of issues, each with its dimension,
a concrete description, and a suggested fix.

### Fix and re-dispatch loop

If the reviewer returns issues:
1. Fix each issue in the document on disk (Edit tool).
2. Re-dispatch the reviewer subagent with the updated document.
3. Maximum 3 iterations total.

**Convergence guard:** if the reviewer returns the same issues on consecutive iterations (the
fix didn't resolve them, or the reviewer disagrees with the fix), stop the loop and persist
those issues as a `## Reviewer Concerns` section in the document rather than looping further.

If the subagent fails, times out, or is unavailable — skip the loop. Tell the user "Spec
review unavailable — presenting unreviewed doc." The document is already on disk; this loop is
a quality bonus, not a gate.

### Report

After the loop completes (PASS, max iterations, or convergence guard), tell the user: "The doc
survived N rounds of adversarial review. M issues caught and fixed. Quality score: X/10." If
issues remain, the `## Reviewer Concerns` section records them for downstream steps.

---

## Step 2 — Technical Review of the Plan

These four sections assess the PLAN's technical soundness. No new diff exists yet, so cite
existing code (codegraph / Read) where the plan touches it, and reason about the proposed
approach where it does not.

**Copy this checklist into your response. Tick each box as you finish.** You MUST NOT move to
the verdict with any box unticked. If a section genuinely has zero findings, say "No issues,
moving on" — but you MUST evaluate it; never skip a section because "it's just a doc."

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

### ① Architecture review
- [ ] Overall design + component boundaries; dependency graph + coupling; data-flow patterns +
  bottlenecks; scaling + single points of failure; security architecture (auth, data access,
  API boundaries); whether a key flow deserves an ASCII diagram in the plan.
- For each new codepath or integration point the plan introduces, describe one realistic
  production failure scenario and whether the plan accounts for it.
- New artifact (binary, package, container)? How does it get built, published, updated — is
  that in the plan or deferred?

### ② Code quality review
- [ ] Code organization + module structure; DRY violations (be aggressive); error-handling
  patterns + missing edge cases; technical-debt hotspots; over- or under-engineering relative
  to the plan's constraints; whether ASCII diagrams in touched files stay accurate.

### ③ Test review
- [ ] For each success criterion in plan.md: name the command that will prove it, and confirm
  it comes from the project's build config — never invented from memory. Identify coverage
  gaps the plan does not yet account for.

### ④ Performance review
- [ ] N+1 / database access patterns; memory upper bounds; caching opportunities; slow or
  high-complexity code paths the plan introduces.

**For each issue found in any section, call AskUserQuestion individually — one issue per
call.** Present 2-3 options (include "do nothing" where reasonable), state your recommendation
with a one-line reason, and **STOP**: do NOT proceed to the next section or assign a verdict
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

## Outside Voice — Independent Plan Challenge

After the review sections are complete, run an independent second opinion from a different
AI system. This is a standard step, not an opt-in — two models agreeing on a plan is a
stronger signal than one model's thorough review.

**Preflight:** `bun ${CLAUDE_PLUGIN_ROOT}/bin/codex.ts probe` → exit 0 = Codex available;
exit != 0 = fall back to a Claude subagent (the probe already classified why). Never block.

**Construct the challenge prompt.** Read the plan being reviewed. Then build:

"You are a brutally honest technical reviewer examining a development plan that has already
been through a structured review. Your job is NOT to repeat that review — find what it
missed: logical gaps and unstated assumptions that survived scrutiny, overcomplexity (is
there a fundamentally simpler approach?), feasibility risks taken for granted, missing
dependencies or sequencing issues, and strategic miscalibration (is this the right thing to
build at all?). Be direct. Be terse. No compliments — just the problems.

THE PLAN:
<plan content, truncated to 30KB with a note if longer>"

**If Codex available**, pipe the prompt:
`<prompt> | bun ${CLAUDE_PLUGIN_ROOT}/bin/codex.ts run review`
Set the Bash `timeout` to 300000 (5 min). Present the output verbatim under a
`CODEX SAYS (plan review — outside voice):` header. All errors are non-blocking — auth
failure / timeout / empty response → note it and fall back to the Claude subagent below.

**If Codex unavailable (or it errored)**, dispatch a fresh-context Claude subagent (Agent
tool, 5-min cap) with the same prompt. Present under `OUTSIDE VOICE (Claude subagent):`.
Subagent fails → "Outside voice unavailable. Continuing."

**Cross-model tension.** Note every point where the outside voice disagrees with the review
findings:

```
CROSS-MODEL TENSION:
  [Topic]: Review said X. Outside voice says Y. [Both views, neutrally. State what context
  you might be missing that would change the answer.]
```

**User Sovereignty.** Do NOT auto-incorporate the outside voice's recommendations. For each
substantive tension point, AskUserQuestion (RECOMMENDATION line + completeness scores):
- A) Accept the outside voice (apply this change)
- B) Keep the current approach (reject it)
- C) Investigate further before deciding

Wait for the user. Cross-model agreement is a strong signal, not permission to act — you may
say which argument is more compelling, but MUST NOT apply it without explicit approval. If
the user picks B, the current approach stands — do not re-argue.

If no tension points exist: "No cross-model tension — both reviewers agree." The outside
voice's findings carry into this review's verdict like any other finding.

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
- Confidence 1-2 → suppress entirely (from specialist merge rules).

---

## Step 4 — Finding Format Specifications

and existing template display format.

### JSON finding schema (specialist subagent output)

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
  "specialist": "performance",
  "evidence": "The map call at line 47 triggers N queries",
  "test_stub": "it 'does not emit N queries' do ... end"
}
```

Required: severity, confidence, path, category, summary, specialist.
Optional: line, fix, fingerprint, evidence, test_stub.

### Display format

```
[SEVERITY] (confidence: N/10, specialist: name) path:line — summary
  Fix: recommended fix
  [If MULTI-SPECIALIST CONFIRMED: show confirmation note]
```

For findings from the 8-dimension audit (Step 2):
```
[SEVERITY] (confidence: N/10) <dimension> — <description>
Plan: "<exact sentence>" | Code: `file:line`
```

### Fingerprint format

`{path}:{line}:{category}` when line is present, or `{path}:{category}` when
line is absent. Used for deduplication across specialists and cross-review
suppression.

---

## Step 5 — Verdict Gate

**BLOCKING: You MUST pass this gate before writing the verdict file.**

verdict logic (review.ts lines 62-65).

- [ ] ALL 4 technical review sections ticked → proceed
- [ ] Failure Modes table present AND complete → proceed
- [ ] Data Flow ASCII diagram present when the plan introduces a non-trivial flow → proceed
- [ ] Any required box unticked → go back, complete the missing section, re-check
- [ ] 0 findings across all sections → verdict = **PASS**
- [ ] Findings exist, all with confidence >= 5 → verdict = **FAIL**
- [ ] Failure Modes table empty for a new codepath → verdict = **FAIL** (forced)
- [ ] Confidence < 5 findings properly suppressed to appendix

**Verdict logic:**
- **PASS**: the plan is technically sound enough to proceed.
- **FAIL**: the plan has open technical issues that must go back to /plan or be explicitly accepted by the user.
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

(review.ts lines 74-169).

Get the filename:
```bash
bun ${CLAUDE_PLUGIN_ROOT}/bin/decisions.ts name eng-review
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

### Findings
| 维度 | plan.md 原句 / 代码位置 | 严重度 | 处置 |
|------|---------------------------|--------|------|

### Failure Modes
| CODE PATH | WHAT CAN GO WRONG | EXCEPTION CLASS | RESCUED? | RESCUE ACTION | USER SEES | TEST? |
|-----------|-------------------|-----------------|----------|---------------|-----------|-------|

### Data Flow
(ASCII flow diagram)
(Edge-case table)

### Plan Technical Assessment
- Architecture: <PASS/FAIL summary>
- Code quality: <PASS/FAIL summary>
- Test strategy: <PASS/FAIL summary>
- Performance: <PASS/FAIL summary>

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

## Review Readiness Dashboard

After the verdict is written, read the decision log and display the dashboard:

`bun ${CLAUDE_PLUGIN_ROOT}/bin/decisions.ts status <plan-dir>`

Show the most recent entry per type (plan-review, eng-review, review); ignore entries older
than 7 days.

```
+====================================================================+
|                    REVIEW READINESS DASHBOARD                      |
+====================================================================+
| Review        | Runs | Last Run            | Status    | Required  |
|---------------|------|---------------------|-----------|-----------|
| plan-review   |  1   | 2026-03-16 15:00    | clean     | always    |
| eng-review    |  1   | 2026-03-16 15:02    | clean     | when code |
| review        |  1   | 2026-03-16 16:10    | clean     | post-impl |
+====================================================================+
| VERDICT: CLEARED — required reviews passed                         |
+====================================================================+
```

**Verdict logic:**
- **CLEARED** — every review required at this stage has a "clean" entry within 7 days.
- **NOT CLEARED** — a required review is missing, stale (>7 days), or has open issues.
- A plan-stage run requires plan-review (and eng-review when the code signal is true); a
  post-implementation run also requires review.

**Staleness:** for an entry whose stored `commit` differs from current HEAD, run
`git rev-list --count <stored-commit>..HEAD` and note "may be stale — N commits since
review". All entries at HEAD → no staleness note.

### Persist decision

After writing the verdict file, log the machine record (this is what phase-gate reads — the
.md is for humans):

`bun ${CLAUDE_PLUGIN_ROOT}/bin/decisions.ts log <plan-dir> '<json>'`

The JSON record:
- `type` = plan-review | eng-review | review
  - `autoplan` is NOT a log type. /autoplan writes child review records with `via:"autoplan"`.
- `status` = clean (no blocking findings) | issues_found (blocking findings remain) | skipped (not applicable)
- Optional, mirroring the md report so the jsonl is a real machine counterpart of it:
  - `issues_found` (number), `critical_gaps` (number), `unresolved` (number)
  - `commit` (current HEAD short sha — `git rev-parse --short HEAD`, for staleness detection)
  - `via` (who ran it — e.g. "autoplan" when dispatched; omit when run standalone)
  - `findings` (array of per-finding action records for cross-review dedup):
    - `fingerprint` = stable `path:line:category`
    - `action` = skipped | fixed | auto-fixed
    - `file` = repo-relative file path
  - Review-specific (for `type:"review"` only; dashboard and cross-review-dedup consume these):
    - `critical` (number), `informational` (number), `quality_score` (number)
    - `specialists` (object of `name → {dispatched:bool, findings?:number, critical?:number, informational?:number}`)

Examples:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/decisions.ts log <plan-dir> '{"type":"review","status":"clean","issues_found":0,"critical_gaps":0,"commit":"a1b2c3d"}'`
`bun ${CLAUDE_PLUGIN_ROOT}/bin/decisions.ts log <plan-dir> '{"type":"plan-review","status":"clean","issues_found":0,"via":"autoplan","commit":"a1b2c3d"}'`
`bun ${CLAUDE_PLUGIN_ROOT}/bin/decisions.ts log <plan-dir> '{"type":"review","status":"issues_found","issues_found":1,"commit":"a1b2c3d","findings":[{"fingerprint":"src/app.ts:42:correctness","action":"skipped","file":"src/app.ts"}]}'`
`bun ${CLAUDE_PLUGIN_ROOT}/bin/decisions.ts log <plan-dir> '{"type":"review","status":"clean","issues_found":0,"critical":0,"informational":0,"quality_score":9,"specialists":{"testing":{"dispatched":true,"findings":0}},"commit":"a1b2c3d"}'`

Only `skipped` findings are used to suppress future repeats. `fixed` and `auto-fixed` are
logged for auditability but MUST be re-checkable in later reviews.

Decide `status` directly from the findings — there is NO PASS/FAIL verdict enum to map. The
md's human "VERDICT:" line is prose for readers; this jsonl `status` is the machine truth.

MUST retry once if the log command fails. Still failing after retry → note it and continue:
the .md preserves the findings for humans, and a missing log entry makes phase-gate report
"not reviewed" (fail-safe — the gate stays closed).

## Exit

- Findings presented to the user via AskUserQuestion → verdict assigned → the
  eng-review file written.
- Dispatched by /autoplan: just return; autoplan reads the latest eng-review file.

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
