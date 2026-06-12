---
name: plan-review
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
metadata:
  sf-type: pipeline
  sf-module: plan-review
  version: "1.0.0"
---

<!-- PREAMBLE (tier 2) -->
<!-- preamble:env -->
Resolve the project slug ONCE at entry: `slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")` and reuse it for every per-project store path (learnings + requirement folders under projects/{slug}/).
Voice: lead with the point, concrete, no AI-vocab. Completion status: DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT.
Routing: pipeline DAG + gate order owned by lib/skill-routing.ts. On high-risk ambiguity, stop and ask (2-3 options).
Routing setup (first run, once per project): if the project root CLAUDE.md has no `## Skill routing` AND no marker file `~/.strictest-father/projects/{slug}/routing-declined` exists, offer (AskUserQuestion) to add the routing block — on accept append `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-routing-block.ts` output to ./CLAUDE.md (optionally git add+commit), on decline `touch` the marker. Skip silently if already present or declined.
Context recovery: on resume, run `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts status <slug>` for position, then read the requirement folder's artifact chain (design.md / autoplan.md / tasks.jsonl) for content. AskUserQuestion = decision brief.
<!-- /PREAMBLE -->

Critique the design doc's approach before any code. Dispatched = dual voices +
buckets (autoplan owns that); standalone = single voice, ask the user per finding,
never auto-edit.

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-search.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

## Step 1 — Gate
Need a design doc. Standalone: self-check it exists and the plan sections are written.

## Step 2 — Scope (one question)
Ask the review scope: full or incremental.

## Step 3 — Decision checklist (each item → a Concern or pass)
- D0 existing-code leverage (avoid reinventing) — use /codegraph to check for duplicates; degrade to Read/grep when unavailable
- D0-bis approach re-validation (does the direction still hold)
- D1 error-path coverage
- D2 edges / boundaries
- D3 premises check: the design doc must show challenged premises (folded into Approaches/Risks as ✅ confirmed / ⚠️ revised / ❌ rejected). None challenged → flag it; this is reviewer judgment, not a machine gate.
- D4 scope boundary (creep?)
- D5 internal consistency
- D5-bis direction
- D6 temporal / ordering

These are agent judgments (semantic), not scriptable.

## Step 4 — Wrap up
Compose the approach assessment and return it + Concerns to autoplan, which folds them
into its single review artifact. The design doc is frozen — never write it; standalone
runs report inline. Backbone problems found standalone → recommend /plan supersede
(a new doc), never edit the frozen one.

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-log.ts <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
