---
name: scenarios
description: |
  Generate per-task Gherkin scenarios from the reviewed design + task ledger,
  one group at a time, then adversarially validate them. One task = one
  scenarios/{Tnnn}.md file; that file IS the task's acceptance standard.
  Always BDD. Non-code tasks skip this phase entirely.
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
  version: "2.0.0"
---

<!-- PREAMBLE (tier 2) -->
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
<!-- /PREAMBLE -->

Consume design.md + autoplan.md + the task ledger, and write scenarios per
task for ONE group per run (group = the trusted batch size). The scenario file
is the acceptance criterion of its task — there is no separate numbered list.
BDD for code-track rows; **non-code rows have no scenarios phase** (their
status jumps todo → implement directly).

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-search.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

## Iron contract — never write half-broken scenarios

Build each file, then validate structure with
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-scenarios-validate.ts <req-dir>/scenarios/<Tnnn>.md`
(title `# Tnnn: <task_name>` must match the filename; ≥1 `###` Given/When/Then
block or ≥1 `> Covered-by: Txxx` line; exit 1 = structural errors printed as
JSON) before moving on. Fixes overwrite the broken block in place.

## Step 1 — Gate + pick the group

Pick the next group whose code-track rows sit at `todo` (ask the user when
several qualify). For each task in the group:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts get <slug> <req> <id>` → its row.
- `track=non-code` → skip silently (no scenarios phase for that row).
- otherwise `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-phase-gate.ts scenarios <slug> <req> <id>`
  (exit 0 = autoplan verdict open; exit 1 = FAIL, show prompt; exit 2 = ledger unreadable).
A task whose scenarios/{Tnnn}.md already exists → VALIDATE/REFRESH mode
(re-validate; re-gen only what its source changed). Modes, not gate verdicts.

## Step 2 — Generate (BDD, per task, batch by group)

Inputs: design.md (frozen why-snapshot) + autoplan.md (review resolutions) +
the task row (task_name / files / verify / why — the row is self-contained).
Write `scenarios/{Tnnn}.md`, title line `# Tnnn: <task_name>`:
- `task_type=feature|change` → behavior scenarios: `### title` + Given/When/Then.
- `task_type=change|refactor` → use /codegraph to explore the existing code as
  context (degrade to Read/grep when unavailable).
- `task_type=refactor` → characterization/invariant scenarios that pin
  preserved behavior; do not invent new behavior.
Shared behavior across tasks: first task writes the scenario, later tasks
write a reference line `> Covered-by: Txxx` instead of copying — every
scenario has exactly one home.
Group-level integration behavior hangs on the group's LAST task.
Apply the bdd skill's rules. The design doc stays frozen; never write it.

## Step 3 — Adversarial validation (per group batch)

Challenge what you wrote (dual-voice when dispatched / single standalone):
① coverage of design-implied edges/error-paths ② business fidelity (does each
Given/When/Then faithfully express what the task must do) ③ open challenge.
- Scenario-level finding → fix the block in place.
- Requirement-level finding (the design itself has a hole) → backbone → ask
  the user → resolution lands in autoplan.md (the doc stays frozen), then
  re-gen the affected scenario files. Bounded by the global ≤3-cycle cap.

## Step 4 — Stamp the batch

Per task, after its file validates:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts set-status <slug> <req> <id> scenarios`
(the stamp is the claim; the file is the evidence — gates check both).

Closes to: /implement (its gate per task = scenarios stamp + scenarios/{Tnnn}.md present).

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-log.ts <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
