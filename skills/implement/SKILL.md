---
name: implement
description: |
  Implementation phase. Work the task ledger one task at a time: group = one
  branch, task = one commit tagged [req-Tnnn]. Code tasks are TDD against
  their scenarios/{Tnnn}.md; non-code tasks produce the deliverable directly.
  Commit gates are script-enforced: claiming needs a clean worktree.
  Use when asked to "implement", "build it", "write the code".
allowed-tools:
  - Bash
  - Read
  - Write
  - Edit
  - Agent
triggers:
  - implement
  - build it
  - 编码 / 实现
preamble-tier: 3
metadata:
  sf-type: pipeline
  sf-module: implement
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

Implement task rows, one at a time; design.md is the map, the row is the work
order. Methodology follows the row `track`: **code → TDD** (RED→GREEN→REFACTOR)
against the task's scenario file; **non-code → no test cycle** — produce the
deliverable and note which design requirement each section satisfies (LLM-judged,
not script-verified). Progress needs no notes file: the ledger stamp + the
tagged commit ARE the progress record.

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-search.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

## Step 1 — Pick the group, open the branch

Pick the next group whose tasks are ready (deps satisfied; ask when several
qualify). Group = branch unit:
1. `git checkout -b <branch>` (e.g. `refactor-<group>`; later groups branch
   from the freshest main — main drift is digested by the latecomer).
2. Stamp the branch on every row of the group:
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts set-branch <slug> <req> <group> <branch>`

## Step 2 — Per task: gate → claim → build → commit

Loop tasks of the group in deps order. Per task `<id>`:

1. **Gate**: `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-phase-gate.ts implement <slug> <req> <id> [--code]`
   (exit 0 = PASS; exit 1 = FAIL, show the printed prompt — code track needs the
   scenarios stamp + scenarios/{Tnnn}.md on disk, non-code needs the autoplan
   verdict; exit 2 = ledger unreadable, fix that first).
2. **Claim**: `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts set-status <slug> <req> <id> implement`
   — the CLI refuses if the worktree is dirty (previous task's work must be
   committed first; two tasks' changes never blur together).
3. **Build**:
   - Read the row (task_name / files / verify / why — self-contained) +
     scenarios/{Tnnn}.md + design.md for constraints. /codegraph for existing
     structure on change/refactor rows (degrade to Read/grep).
   - `track=code`, feature/change: RED — translate the scenario's
     Given/When/Then into a failing test, then GREEN, then REFACTOR (tdd skill's rules).
   - `track=code`, refactor: passing baseline first; characterization tests
     must be green ON THE OLD CODE before restructuring; one small structural
     change per verify run.
   - `track=non-code`: write/revise the deliverable; map sections to design
     requirements in prose.
   - Stay inside the row's `files[]` — the merge gate diffs against the union.
   - Run the row's `verify[]` commands; all green before committing.
4. **Commit**: one commit, message prefixed `[<req>-<id>]` — this tag is the
   done-stamp's evidence later. Optional third gate: a commit-msg hook running
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-commit-gate.ts <slug> <req> "$1"`
   (tag valid + row claimed + staged ⊆ files[]; opt-in, not auto-installed).

Independent tasks (non-overlapping `files[]`) may go to parallel sub-agents —
but commits stay serialized per branch (one claim at a time per worktree).

## Step 3 — Hand the group to review

When every task of the group has its tagged commit and green verify:
→ /review per task (verdict files reviews/{Tnnn}.md; done stamps happen there).
After all rows of the group are done → the merge gate:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-merge-gate.ts <slug> <req> <group>`
(① group all done ② diff ⊆ files union ③ Full-Verify green) → merge the branch.

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-log.ts <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
