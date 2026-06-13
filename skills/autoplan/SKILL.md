---
name: autoplan
description: |
  Review orchestrator, second pipeline phase. Reads the frozen design.md in
  the requirement folder, dispatches sub-reviews (plan-review always;
  tech-review when code), synthesizes findings, and writes the review verdict
  to autoplan.md — the mutable companion to the frozen design doc. Pure review
  — it splits nothing and writes no ledger; /split owns the ledger.
  Use when asked to "review the plan", "autoplan", before splitting.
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

`plan → autoplan → split → scenarios → implement → review`

- **plan** — the only writer of the requirement folder + frozen design.md.
- **autoplan** — pure review; writes the Verdict to autoplan.md (design.md stays frozen).
- **split** — the ONLY birthplace of the task ledger (tasks.jsonl). Mandatory.
- **scenarios** — per-task Gherkin scenarios (scenarios/{Tnnn}.md).
- **implement** — one task = one branch (group) + one commit tagged [req-Tnnn].
- **review** — per-task verdict file (reviews/{Tnnn}.md); APPROVE unlocks done.

Gates (sf-phase-gate) enforce artifact presence before each phase. Done stamps
require three script-verified pieces of evidence, never LLM self-report.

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

1. **Position** — `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts status <slug>` →
   reports every requirement folder's state (in-progress n/N | planned-not-split
   | closed). Corrupt lines surface as WARN, never silently swallowed.

2. **Content** — for the active requirement, read the artifact chain:
   `design.md` (frozen why-snapshot) → `autoplan.md` (review verdict +
   resolutions + split records) → `tasks.jsonl` (ledger rows). Each artifact
   knows exactly one thing; there are no duplicate facts and no tombstone files.

Phase probe (script, not file-reading): rows open with `todo` in byStatus →
/scenarios (it skips non-code tasks itself), no `todo` left → /implement.
`planned-not-split` → `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-phase-gate.ts split <slug> <req>`:
exit 0 → /split (verdict is in), exit 1 → /autoplan (review pending).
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

Review the frozen design doc and record a verdict. design.md stays frozen and
read-only; the review conclusion is written to autoplan.md — the mutable
companion that carries the verdict and resolutions, and that /split later
backfills with its Full-Verify and Split Record lines. No ledger writes.
Sub-reviews return findings via dialog (no intermediate files).

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-search.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

---

## Step 0 — Pre-flight (every run)

1. **Locate the requirement.**
   - Called from /plan: the requirement id is handed to you.
   - Standalone: `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts status <slug>` →
     pick a folder with design.md.
     └─ None → stop. "No design doc to review."

2. **Gate the design doc.**
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-design-validate.ts <design.md> <slug>`
   - exit 0 → proceed.
   - exit ≠ 0 → BLOCKED. Stop. Point back to /plan.

3. **Read the rules.** Read CLAUDE.md.

4. **Read the design doc** in full.

5. **Load prior learnings.**
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-search.ts search <slug> autoplan`

---

## Step 1 — Track routing (script decisions, not LLM guesses)

1. **Code or not?**
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-code-detect.ts design.md` → `{code: true|false}`
   - `code=true` → dispatch plan-review AND tech-review.
   - `code=false` → dispatch plan-review only.

2. **Dual-voice probe.**
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-codex-run.ts probe` → JSON
   - Available → each reviewer runs twice (Claude + Codex voice).
   - Unavailable → single-voice. Degradation does NOT block the review.

---

## Step 2 — Dispatch reviewers (Agent tool, parallel)

For each reviewer to dispatch, use the Agent tool. Reviewers run in parallel —
they do not depend on each other.

**Claude voice:**

- Agent: "You are /plan-review. Review the design doc at `<design.md path>`.
  Follow the six-dimension checklist in your skill file. Return all findings
  as a structured list: {dimension, design doc quote, severity, confidence,
  suggestion}. Also return the dimension checklist showing every dimension
  was examined. Do NOT write any file."

- Agent (only if code=true): "You are /tech-review. Review the design doc at
  `<design.md path>`. Follow the six-dimension checklist in your skill file.
  Return all findings + the three mandatory outputs (NOT in scope, What already
  exists, Split suggestions draft). Do NOT write any file."

**Codex voice** (only if probe returned available):

- Same prompts, routed through `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-codex-run.ts consult`
  (prompt on stdin → JSON {status, agent_text, …}).

**Exception handling:**

- Reviewer crash or timeout → retry once. Still failing → mark that
  voice as unavailable, proceed with the remaining voice(s).
- Both voices for a reviewer fail → that reviewer's findings are empty,
  marked "reviewer unavailable." The review continues with what remains.
  A partial review is better than a blocked pipeline.

---

## Step 3 — Synthesize (LLM judgment + user decides every disagreement)

You now have one or two sets of structured findings per reviewer.

### 3.1 Dimension-by-dimension comparison

For each dimension from each reviewer, compare the two voices:

- **Same conclusion** → CONFIRMED. Merge into one entry, mark "both voices agree."
- **Different conclusions** → DISAGREE. Present to the user via AskUserQuestion:
  "Claude says X. Codex says Y. You decide." Wait for the answer before moving on.
- **One voice only** → mark as single-voice finding.

### 3.2 Premise gate (hard rule)

Count the design doc's premises that were confirmed during plan-review:
- ≥1 confirmed → gate passes.
- 0 confirmed → Verdict is forced to FAIL. This is not a judgment call —
  a design with zero confirmed premises cannot proceed.

### 3.3 Compose the review conclusion

Write autoplan.md in the requirement folder (Write — it is a fresh file; design.md
is never touched). The `Verdict:` line MUST be top-anchored (column 0, exactly one
in the file) — sf-phase-gate parses it byte-for-byte; a `###`-prefixed or indented
line will NOT be read and the split gate stays shut.

```markdown
# Review (autoplan, {date})

Verdict: {PASS | PASS_WITH_CONCERNS | FAIL}

## Premise Gate

- ✅ confirmed: {N}
- ⚠️ revised: {N}
- ❌ rejected: {N}

## Concerns

{For each finding: dimension | design doc quote | severity | resolution | voice source}

## NOT in scope

{From tech-review, or "none" if code=false}

## What already exists

{From tech-review, or "none" if code=false}

## Split Record

{Leave empty. /split backfills Full-Verify and split/re-split records here.}
```

---

## Step 4 — Pre-gate checklist (confirm before asking the user)

Before presenting the final gate, verify every item. Missing items → go
back and produce them. Max 2 retries.

- [ ] plan-review returned findings (or was unavailable, noted above)
- [ ] tech-review returned findings (or code=false, skipped with note)
- [ ] Every dimension from every reviewer has a result
- [ ] Premise gate counts are recorded
- [ ] Review conclusion written to autoplan.md (top-anchored Verdict line)
- [ ] NOT in scope section present (or "none" if code=false)
- [ ] What already exists section present (or "none" if code=false)
- [ ] Outside voice ran (Claude, Codex if available — or noted unavailable)

---

## Step 5 — Final approval gate (user decides)

Present the summary to the user via AskUserQuestion:

- Verdict recommendation: PASS / PASS_WITH_CONCERNS / FAIL
- Number of HIGH / MEDIUM / LOW findings
- Any disagreements between voices that the user resolved
- Premise gate status

Options:
- **A) Approve** — the verdict is final. autoplan.md now carries the review.
- **B) Approve with changes** — user specifies what to change, you update the
  Concerns section and re-present the gate.
- **C) Revise the design** — back to /plan. Use the supersede route to create
  a new design doc that addresses the issues found here.
- **D) Reject** — the design is fundamentally unsound. Scrap it and start over
  in /plan.

---

## Exit

- PASS / PASS_WITH_CONCERNS → "Run /split to create the task ledger."
  /split's entry gate parses the Verdict from autoplan.md.
- FAIL → "Back to /plan. Use supersede to replace this design with a revised one."
- User selected C (revise) or D (reject) → same as FAIL: back to /plan.

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-log.ts <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
