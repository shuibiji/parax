---
name: review
description: |
  Per-task code review. One task = one reviews/{Tnnn}.md whose top-anchored
  `Verdict: APPROVE|BLOCKED` machine line is what the done gate parses.
  Reviews the task's tagged commit diff against its scenario file; mechanical
  findings are FIXED ON THE SPOT; BLOCKED re-reviews overwrite the same file.
  Use when asked to "review the code", "code review".
allowed-tools:
  - Bash
  - Read
  - Write
  - Edit
  - Agent
  - AskUserQuestion
triggers:
  - review the code
  - code review
  - 代码评审
preamble-tier: 3
metadata:
  sf-type: pipeline
  sf-module: review
  version: "2.0.0"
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

## Karpathy Guidelines

**1. Think Before Coding** — State assumptions explicitly. If unclear, stop. Name
what is confusing. Ask. Surface tradeoffs, don't pick silently.

**2. Simplicity First** — Minimum code. No features beyond what was asked. No
abstractions for single-use code. If 200 lines could be 50, rewrite it.

**3. Surgical Changes** — Touch only what you must. Don't "improve" adjacent code.
Match existing style. If you notice unrelated dead code, mention it — don't delete
it unless asked.

**4. Goal-Driven Execution** — Turn tasks into verifiable goals. Define success
criteria upfront. Loop until verified.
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
- **autoplan** — pure review; produces the autoplan.md Verdict machine line.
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
   `design.md` (frozen scope) → `autoplan.md` (review verdict) →
   `tasks.jsonl` (ledger rows). Each artifact knows exactly one thing;
   there are no duplicate facts and no tombstone files.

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

Review one task's work and stamp it with evidence. The diff under review is
small by construction (one task ≤ 5-10 files, one tagged commit) — problems
are caught in place, not by implicating the whole batch. Mechanical findings
are fixed on the spot; judgment calls go to the user. No fix-task queue, no
bounce loop.

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-search.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

## Step 1 — Mode split + gate

Pipeline mode reviews a task row: `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts get <slug> <req> <id>`.
- Row exists → run `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-phase-gate.ts review <slug> <req> <id>`
  (exit 0 = implement claimed, there is work to review; exit 1 = FAIL, prompt
  /implement; exit 2 = ledger unreadable).
- No row (or explicit standalone ask) → **standalone mode**: no gate, review
  the working diff on its own merits, report inline, write nothing.

## Step 2 — Load (pipeline)

- The task's commits: `git log --oneline --fixed-strings --grep="[<req>-<id>]"`
  and their combined diff — that is the review surface.
- The row itself (files / verify / why) + scenarios/{Tnnn}.md (the acceptance
  standard; non-code rows have none) + design.md for constraints (read-only).
- /codegraph for structure facts (degrade to Read/grep when unavailable).

## Step 3 — Judge

`track` comes from the row; it gates the scenario line and test-quality.
- **Scenario line (track=code)**: does the implementation honor each scenario
  block (or its Covered-by source) — Given/When/Then realized by a real test?
  Spot-check translation fidelity: scenario→test is the one link no script can
  verify, so READ the test against the scenario text. For refactor rows,
  confirm characterization tests were green on the OLD code first (git history
  shows the test commit preceding the restructure).
  For `track=non-code`: judge deliverable-vs-design coverage by reading.
- **Diff check (both)**: changed files ⊆ the row's `files[]`; row's `verify[]`
  re-run green. Stray changes are findings.
- **Dimension line**: 1 quality · 2 security (critical pass) · 3 test quality
  (code track) · 4 ops & consistency · 5 (optional) codex adversarial
  (_Outside voice (optional)_: dual-voice challenge — a Claude subagent (Agent tool) AND codex via the unified adapter `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-codex-run.ts <mode>` (prompt on stdin; returns JSON {status, agent_text, has_p1, ...} — present agent_text verbatim, never invoke the codex CLI directly). You merge their judgments per-dimension (agree=CONFIRMED / differ=DISAGREE→ask user / status≠ok=single voice, do not halt). Each runs once; never auto-applied.; terminal phase → single voice; unavailable → note
  degradation, continue single-voice).

## Step 4 — Resolve findings on the spot

- Mechanical (behavior-preserving: naming, dead code, missed error path, doc
  drift) → **AUTO-FIX applied directly**, recorded in the verdict file
  (file + before→after), amended into the task's commit (`git commit --amend`
  or a follow-up `[<req>-<id>]` commit). Re-run the row's verify; a fix that
  breaks it is reverted and downgraded to a finding.
- Behavior/intent-change → never auto-fix; ask the user (backbone changes
  route to /plan supersede).
- Observation → record only (a genuinely new work item goes to /split re-split,
  not into this file).

## Step 5 — Stamp the verdict (machine line, done gate's evidence)

Write `reviews/{Tnnn}.md` in the requirement folder:
- title `# Review: <Tnnn>`
- the machine line, top-anchored, exactly one: `Verdict: APPROVE` or `Verdict: BLOCKED`
  (the done gate parses it — only APPROVE lets done stamp)
- `Commits: <short-hashes>` (human convention — the done gate checks git log itself)
- `## Scenario Line` (per scenario: realized-by which test) · `## Diff Check` · `## Findings`

Then advance the row:
- APPROVE → `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts set-status <slug> <req> <id> review`
  then `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts set-status <slug> <req> <id> done`
  (the CLI verifies: APPROVE line + a `[<req>-<id>]` commit in git log + clean worktree).
- BLOCKED → leave status at review; fix via /implement, then re-review
  **overwrites this same file** (latest verdict is the only valid one) and the
  first round's blocker gets one line in the row's note:
  `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts set-status <slug> <req> <id> review "first round BLOCKED: <gist>, fixed"`

All rows of the group done → `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-merge-gate.ts <slug> <req> <group>` → merge.
All rows of the ledger done/close → the requirement is closed (the ledger IS the tombstone).

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-log.ts <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
