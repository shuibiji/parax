---
name: implement
description: |
  Implementation phase. Read the frozen design + autoplan tasks + scenarios
  (three sources); build the verified design as code, always TDD, every scenario
  honored. Loop per minimal unit (one task), not the whole plan at once.
  Writes its own work notes artifact; the design doc stays frozen.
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
  version: "1.0.0"
---

<!-- PREAMBLE (tier 3) -->
<!-- preamble:env -->
Resolve the project slug ONCE at entry: `slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")` and reuse it for every per-project store path (profile/timeline/learnings under projects/{slug}/).
Voice: lead with the point, concrete, no AI-vocab. Completion status: DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT.
Routing: pipeline DAG + gate order owned by lib/skill-routing.ts. On high-risk ambiguity, stop and ask (2-3 options).
Routing setup (first run, once per project): if the project root CLAUDE.md has no `## Skill routing` AND no marker file `~/.strictest-father/projects/{slug}/routing-declined` exists, offer (AskUserQuestion) to add the routing block — on accept append `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-routing-block.ts` output to ./CLAUDE.md (optionally git add+commit), on decline `touch` the marker. Skip silently if already present or declined.
Context recovery: on resume, read recent timeline + profile + design docs. AskUserQuestion = decision brief.
Project env: TypeScript + Bun (bun test). Search before building; on test failure, triage in-branch vs pre-existing before stopping.
<!-- /PREAMBLE -->

Implement the verified design one task at a time; the whole design is the map.
Methodology follows the ledger `track`: **code → TDD** (RED→GREEN→REFACTOR, fixed for
code work); **non-code → no test cycle** — produce the deliverable and note which design
requirement each section satisfies. Non-code is LLM-judged, not script-verified.

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-search.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

## Step 1 — Gate (implement has no cold mode)
Run `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-phase-gate.ts implement <slug> <req> <id> [--code]`.
Consumer contract: **exit 0** = PASS, proceed; **exit 1** = FAIL, stop and show the printed
prompt (unreviewed or no scenarios → /autoplan); **exit 2** = ledger/row unreadable, fix that.
Gate keys on the ledger row: code track needs status ≥scenarios-ready + scenarios artifact
on disk; non-code needs ≥reviewed + autoplan artifact.

## Step 2 — Load three sources (whole design = map)
From the ledger row's `artifacts`: ① frozen design doc (`design_doc`, why/constraints — read
only, never write) + the autoplan review artifact (`autoplan`: resolutions + `## Implementation
Tasks`, the execution order); ② scenarios (`scenarios`; each scenario must be honored — they
are the acceptance standard); ③ /codegraph for existing structure and reuse (degrade to
Read/grep when unavailable). Plus the tdd skill's rules. Verify git presence
(`lib/git-diff.ts`; absent → graceful degrade, do not block).

## Step 3 — Implement per minimal unit (loop)
Unit = one task from the autoplan artifact's Implementation Tasks. Independent tasks
(non-overlapping `files[]`; use `sf-diff-scope` for change-area) → parallel sub-agents.
For `type=change|refactor`, use /codegraph to explore existing code structure before making
changes (degrade to Read/grep when unavailable).
Per task:
1. Pair task ↔ the scenarios it realizes. For `track=non-code`, pair task ↔ the design
   requirement its deliverable section satisfies (there are no scenarios).
2. `track=code`, `type=feature|change`: RED — translate the scenario's Given/When/Then into a
   failing test, then GREEN, then REFACTOR.
3. `track=code`, `type=refactor`: start from a passing baseline, add characterization tests
   only when the existing behavior is not pinned, then apply one small structural change and
   re-run verification before the next change. This is GREEN→REFACTOR→GREEN, not invented
   new behavior.
4. `track=non-code`: write/revise the deliverable for this task, no test cycle; record which
   requirement each section satisfies (LLM-judged, not script-verified).
5. Update the work notes artifact per task ROW (not whole-file rewrite) → resumable;
   on resume, skip rows already Completed.

## Step 4 — Write back
Code + tests into the git repo. Work notes go to a NEW artifact
`work/<designDocBase>-implement.md` (under the project dir): Completed / Test Results / Deferred,
updated per task. The design doc is frozen — never write it.

Advance the ledger row when work starts, register the notes artifact when done:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-plan-tasks.ts set-branch <slug> <req> <group> <branch>` (group starts; one branch per group)
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-plan-tasks.ts set-status <slug> <req> <id> implement` (task begins)
Closes to: review (gate reads the ledger row: status + implement artifact).

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-log.ts <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
