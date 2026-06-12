---
name: tech-review
description: |
  Technical sub-review of a code-bearing design: architecture, code quality,
  security, test strategy, performance. Runs only for code work. Dispatched by
  autoplan when code=true (dual-voice) or standalone. Emits implementation tasks.
  Use when asked to "tech review the plan", "review architecture".
allowed-tools:
  - Bash
  - Read
  - Edit
  - AskUserQuestion
triggers:
  - tech review
  - review architecture
  - 技术评审
preamble-tier: 3
metadata:
  sf-type: pipeline
  sf-module: tech-review
  version: "1.0.0"
---

<!-- PREAMBLE (tier 3) -->
<!-- preamble:env -->
Resolve the project slug ONCE at entry: `slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")` and reuse it for every per-project store path (learnings + requirement folders under projects/{slug}/).
Voice: lead with the point, concrete, no AI-vocab. Completion status: DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT.
Routing: pipeline DAG + gate order owned by lib/skill-routing.ts. On high-risk ambiguity, stop and ask (2-3 options).
Routing setup (first run, once per project): if the project root CLAUDE.md has no `## Skill routing` AND no marker file `~/.strictest-father/projects/{slug}/routing-declined` exists, offer (AskUserQuestion) to add the routing block — on accept append `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-routing-block.ts` output to ./CLAUDE.md (optionally git add+commit), on decline `touch` the marker. Skip silently if already present or declined.
Context recovery: on resume, run `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts status <slug>` for position, then read the requirement folder's artifact chain (design.md / autoplan.md / tasks.jsonl) for content. AskUserQuestion = decision brief.
Project env: TypeScript + Bun (bun test). Search before building; on test failure, triage in-branch vs pre-existing before stopping.
<!-- /PREAMBLE -->

Technical critique of a code-bearing design. Dispatched = dual voices + buckets;
standalone = single voice, ask each finding.

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-search.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

## Step 1 — Gate (dual mode)
Need a design doc. Sub-type (frontend/backend/script) from
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-diff-areas.ts <base>` → DiffScope JSON (file
patterns, deterministic) — not LLM.

## Step 2 — Review sections (each → assessment + Concern)
- S1 architecture — use /codegraph for coupling facts (callers/callees/impact) when available; degrade to Read/grep
- S2 code quality — use /codegraph for structure facts when available
- S3 security
- S4 test strategy — **if existing behavior changes and is not covered, a regression test
  is MANDATORY (no AskUserQuestion override).**
- S5 performance
Calibrate confidence (1-10) per finding. Pre-emit gate: self-check before emitting.

## Step 3 — Wrap up
Resolve buckets first (dispatched), then compose the technical assessment + test plan
+ implementation task list (id/title/files/verify per task) and return them to autoplan,
which merges everything into its single review artifact. The design doc is frozen —
never write it; standalone runs report inline.

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-log.ts <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
