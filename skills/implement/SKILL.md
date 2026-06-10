---
name: implement
description: |
  Implementation phase. Read the reviewed design + tasks + scenarios; build the
  verified design as code, always TDD, traceable to SC/CN. Loop per minimal unit
  (one task), not the whole plan at once. Writes Implementation Notes.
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
Methodology follows the header `track`: **code → TDD** (RED→GREEN→REFACTOR, fixed for
code work); **non-code → no test cycle** — produce the deliverable and trace each SC to a
section of it. Non-code traceability is LLM-judged, not script-verified.

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/skills/learn/scripts/search.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

## Step 1 — Gate (FAIL prompts via SC-14; implement has no cold mode)
Run `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-phase-gate.ts implement <designDoc> [--code]`.
Consumer contract: **exit 0** = PASS, proceed; **exit 1** = FAIL, stop and show the printed
prompt (no doc → /plan; unreviewed or no scenarios → /autoplan); **exit 2** = the doc path could
not be read, fix the path. Gate keys on the YAML header `status` (needs ≥reviewed; code=true
needs ≥scenarios-ready). No header → FAIL (run /plan to regenerate).

## Step 2 — Load (whole design = map)
Design doc + `implement-tasks` + scenarios + the tdd skill's rules. Read `type` and `track` from the YAML header. Verify git presence
(`lib/git-diff.ts`; absent → graceful degrade, do not block).

## Step 3 — Implement per minimal unit (loop)
Unit = one task (initial, or a review-fix task with `source_finding`). Independent tasks
(non-overlapping `files[]`; use `sf-diff-scope` for change-area, `sf-tasks-aggregate` for the task list) → parallel sub-agents.
For `type=change|refactor`, use /codegraph to explore existing code structure before making changes (degrade to Read/grep when unavailable).
Per task:
1. Pair task ↔ SC ↔ scenario (Traces / SC-8 id). For `track=non-code`, pair task ↔ SC ↔ the deliverable section it satisfies (there are no scenarios).
2. `track=code`, `type=new|change`: RED — translate the scenario's Given/When/Then into a failing test (review-fix task →
   write a test that reproduces the bug = regression), then GREEN, then REFACTOR.
3. `track=code`, `type=refactor`: start from a passing baseline, add characterization tests only when the existing behavior is not pinned, then apply one small structural change and re-run verification before the next change. This is GREEN→REFACTOR→GREEN, not invented new behavior.
4. `track=non-code`: write/revise the deliverable for this task, no test cycle; record which SC each section satisfies (LLM-judged, not script-verified).
5. Update `## Implementation Notes` per task ROW (not whole-section rewrite) → resumable;
   on resume, skip rows already Completed.

## Step 4 — Write back
Code + tests into the git repo. `## Implementation Notes` (Completed / Test Results /
Deferred), updated per task. Touch only Implementation Notes; never SC/CN (backbone frozen here).

After code, stamp header: `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-header-set.ts status <designDoc> implemented`.
Closes to: review (gate reads header + Implementation Notes).

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/skills/learn/scripts/log.ts <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
