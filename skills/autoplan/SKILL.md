---
name: autoplan
description: |
  Review orchestrator, second pipeline phase. Reads the frozen design.md in
  the requirement folder, dispatches sub-reviews (plan-review always;
  tech-review when code), composes ONE autoplan.md whose top-anchored
  `Verdict:` machine line is the split gate. Pure review — it splits nothing
  and writes no ledger; /split owns the ledger.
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

Review the frozen design and produce a machine-parsable verdict. The design
doc is generated upstream and frozen — autoplan reads it as truth, never
rewrites it; every resolution lands in autoplan.md, which downstream reads ON
TOP of the doc. No splitting here, no ledger writes — the verdict line is
what /split's gate consumes.

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-search.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

## Step 1 — Intake + product-type

The requirement folder is the unit of work: `~/.strictest-father/projects/<slug>/<req>/`.
Read `design.md` (none → stop, prompt `/plan`). The doc is a frozen snapshot:
source of truth, never write it.
Run `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-code-detect.ts <req-dir>/design.md` → JSON
`{code,codeHits,writingHits}` (keyword signal; only adjudicate ambiguity by judgment).
- `code=true`: dispatch tech-review as well.
- `code=false`: plan-review only.
`code` only decides what is dispatched here; the per-task track ruling happens
at /split (row-level), not here.

## Step 2 — Dispatch sub-reviews, serially

For plan-review (always) and tech-review (code=true):
- Each sub-review ALWAYS writes its own file first — `plan-review.md` /
  `tech-review.md` in the requirement folder (one pipeline for standalone and
  dispatched runs). If a fresh file already exists on disk (standalone run
  earlier), reuse it — never dispatch the same review twice.
- **Dual voices**: a Claude subagent (Agent tool, independent, no upstream context) AND
  codex via the unified adapter `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-codex-run.ts review`
  (prompt on stdin; returns JSON {status, agent_text, has_p1, ...} — never invoke the codex CLI directly),
  each apply the review's rubric → you merge per-dimension
  (agree=CONFIRMED / differ=DISAGREE / status≠ok=single-voice degrade). **Each model reviews once.
  DISAGREE never triggers another round — it is classified once and handed to the user.**
- Bucket each finding:
  - touches the scope/approach backbone? → ask the user mid-flow → record the
    resolution in autoplan.md, else record a concern.
  - else unambiguous → record the adjustment (before→after for veto) in autoplan.md.
  - else reasonable-people-differ → taste: hold with a recommendation for the final gate.
- User-Challenge (both voices say the user's direction should change) → ask mid-flow.

## Step 3 — Compose autoplan.md (the verdict artifact)

Write `autoplan.md` in the requirement folder. Downstream reads ONLY this file
(the two sub-review files are archives for audit, not fallback data sources).
Required structure:
- header line `Inputs: plan-review.md + tech-review.md | <date>`
- the machine line, top-anchored, exactly one:
  `Verdict: PASS` | `Verdict: PASS_WITH_CONCERNS` | `Verdict: FAIL`
  (the /split gate parses this line — prose never substitutes for it)
- `## Premise Gate` — the design's Premises challenged/confirmed count
- `## Concerns` — merged findings with severity + resolutions
- `## Split Record` — leave the heading in place; /split backfills the
  `Full-Verify: <cmd>` machine line and its split/re-split records here. Optionally
  include a Split Draft (advice — the authority to cut tasks lives at /split).

## Step 4 — Final approval gate

Present to the user: (a) taste decisions with recommendations; (b) the
adjustment list for per-row veto. User may accept / override / re-run affected
sub-reviews (one global cap of 3 cycles; at the cap with blockers left, hand to user).

After the user approves, finalize the Verdict line to the agreed value.
- PASS / PASS_WITH_CONCERNS → exit: "Run /split to give birth to the task ledger."
- FAIL → exit: back to /plan (supersede if the direction itself fell).

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-log.ts <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
