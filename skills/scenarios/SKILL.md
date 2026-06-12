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
Resolve the project slug ONCE at entry: `slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")` and reuse it for every per-project store path (learnings + requirement folders under projects/{slug}/).
Voice: lead with the point, concrete, no AI-vocab.
Completion status: DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT.
Routing: pipeline DAG + gate order owned by lib/skill-routing.ts. On high-risk ambiguity, stop and ask (2-3 options).
Routing setup (first run, once per project): if the project root CLAUDE.md has no `## Skill routing` AND no marker file `~/.strictest-father/projects/{slug}/routing-declined` exists, offer (AskUserQuestion) to add the routing block — on accept append `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-routing-block.ts` output to ./CLAUDE.md (optionally git add+commit), on decline `touch` the marker. Skip silently if already present or declined.
Context recovery: on resume, run `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts status <slug>` for position, then read the requirement folder's artifact chain (design.md / autoplan.md / tasks.jsonl) for content. AskUserQuestion = decision brief.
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
