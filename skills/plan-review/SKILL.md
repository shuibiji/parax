---
name: plan-review
version: 1.0.0
description: |
  Sub-review of a design doc's approach/premises/scope/error-paths/edges/
  consistency/direction, before building. Always runs (code or not). Dispatched
  by autoplan (dual-voice) or standalone (single voice, ask each finding).
  Use when asked to "review the approach", "critique the plan".
allowed-tools:
  - Bash
  - Read
  - Edit
  - AskUserQuestion
triggers:
  - review the approach
  - plan review
  - 方案评审
preamble-tier: 2
---

<!-- PREAMBLE (tier 2) -->
<!-- preamble:env -->
Detected env (runtime/branch/repo-mode/slug) is obtained via src/bin/ commands (e.g. sf-slug).
Voice: lead with the point, concrete, no AI-vocab. Completion status: DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT.
Routing: pipeline DAG + gate order owned by src/routing.ts. On high-risk ambiguity, stop and ask (2-3 options).
Context recovery: on resume, read recent timeline + profile + design docs. AskUserQuestion = decision brief.
<!-- /PREAMBLE -->

Critique the design doc's approach before any code. Dispatched = dual voices +
buckets (autoplan owns that); standalone = single voice, ask the user per finding,
never auto-edit.

_Prior learnings_: load relevant entries via src/learnings.searchLearnings (query = this skill's domain, bounded --limit). Note "Learning applied" when one informs a step.

## Step 1 — Gate
Need a design doc. Standalone: self-check it exists and the plan sections are written.

## Step 2 — Scope (one question)
Ask the review scope: full or incremental.

## Step 3 — Decision checklist (each item → a Concern or pass)
- D0 existing-code leverage (avoid reinventing)
- D0-bis approach re-validation (does the direction still hold)
- D1 error-path coverage
- D2 edges / boundaries
- D3 premises check via `bun ${CLAUDE_PLUGIN_ROOT}/src/bin/sf-premises.ts <designDoc>` → JSON `{confirmed,revised,rejected,total}`; **exit 1 when total=0** (no premises challenged → hard stop), else exit 0 (SC-11)
- D4 scope boundary (creep?)
- D5 internal consistency
- D5-bis direction
- D6 temporal / ordering

These are agent judgments (semantic), not scriptable.

## Step 4 — Wrap up
Write `## Approach Assessment` to the design doc. Return Concerns to autoplan.
Standalone + you edited backbone (SC/CN/scope) per user approval → stamp the affected
downstream sections "stale, re-review recommended" (I5); do not auto-re-run.

_Capture learnings_: if you found a durable, non-generic insight, log it via src/learnings.logLearning (validates type/key/confidence; dedup key+type). Skip filler.
