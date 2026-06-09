---
name: health
description: |
  Deterministic project health facts. Runs available test/typecheck/lint commands
  and structural reachability scans, writes JSON + markdown reports. Does not
  modify design docs or pipeline status.
allowed-tools:
  - Bash
  - Read
triggers:
  - health
  - code health
  - 代码健康
preamble-tier: 2
metadata:
  sf-type: auxiliary
  sf-module: health
  version: "1.0.0"
---

<!-- PREAMBLE (tier 2) -->
<!-- preamble:env -->
Resolve the project slug ONCE at entry: `slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")` and reuse it for every per-project store path (profile/timeline/learnings under projects/{slug}/).
Voice: lead with the point, concrete, no AI-vocab. Completion status: DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT.
Routing: pipeline DAG + gate order owned by lib/skill-routing.ts. On high-risk ambiguity, stop and ask (2-3 options).
Routing setup (first run, once per project): if the project root CLAUDE.md has no `## Skill routing` AND no marker file `~/.strictest-father/projects/{slug}/routing-declined` exists, offer (AskUserQuestion) to add the routing block — on accept append `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-routing-block.ts` output to ./CLAUDE.md (optionally git add+commit), on decline `touch` the marker. Skip silently if already present or declined.
Context recovery: on resume, read recent timeline + profile + design docs. AskUserQuestion = decision brief.
<!-- /PREAMBLE -->

Collect machine-checkable health facts before review audit. This is a side-channel,
not a pipeline phase: it never writes design-doc status and never fixes code.

## Core Principles
- Deterministic, not diagnostic: runs available test/typecheck/lint + structural reachability
  scan, reports facts. Does not interpret, score, or recommend.
- Side-channel only: never modifies design docs, pipeline status, or code. Consumed by
  /review audit as input.
- Missing tool (no test/typecheck/lint command) is a SKIP item, not a process failure.
  Unsupported runtime degrades structural scan gracefully — do not claim full coverage.

## Usage Scope
- Before /review audit: collect machine-checkable facts for the auditor to consume.
- Manual invocation: `/health` for a quick project snapshot.
- Not applicable: code fixes, design-doc updates, status transitions, scoring/ranking.

## Task Routing
- Called by: user directly (`/health`); review skill (as audit input).
- Does NOT call other SF skills.
- health report is consumed by /review audit as a factual input (not a pipeline dependency).

## Module Index
- skills/health/scripts/health.ts — deterministic health command (tests + typecheck + lint + scan)
- lib/repo-health.ts — shared report building + delta computation + markdown rendering
- skills/health/SKILL.md.tmpl — this template

## Trigger Mechanism
- Manual: user types `/health` or trigger phrases (health / code health / 代码健康).
- Review audit: /review reads the latest health report as factual input.
- No automatic activation — not a hook.

## File Structure
```
skills/health/
├── SKILL.md.tmpl          — template source
├── SKILL.md               — built artifact
└── scripts/
    └── health.ts           — deterministic health command
lib/repo-health.ts          — shared report logic
```
bin/sf-health.ts is removed — the script now lives under skills/health/scripts/.

## On-demand Loading
Follows Agent Skills progressive disclosure (agentskills.io/specification):
1. Metadata tier (~100 tokens): name + description loaded at startup
2. Instructions tier (<5000 tokens): this SKILL.md body, loaded when skill activates
3. Resources tier: scripts/health.ts spawned on demand; lib/repo-health.ts read on demand

SF extension: preamble-tier:2.

## Resource Layering
- Script layer: skills/health/scripts/health.ts + lib/repo-health.ts (machine judgment —
  test/typecheck/lint exit codes + structural reachability, no LLM dependency).
- Template layer: skills/health/SKILL.md.tmpl (LLM guidance — resolve target, present report).
- External dependency: project's own test/typecheck/lint commands (user-configured).

## Script Fallback
scripts/health.ts exit codes + degrade:
- exit 0: report generated (may contain FAIL items — that is factual, not a process error).
- missing test/typecheck/lint command → SKIP item in the report (not a failure).
- unsupported runtime → structural scan degraded; report notes the limitation.
- failing test/typecheck/lint → FAIL item in the report (fact, not process abort).

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/skills/learn/scripts/search.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

## Step 1 — Resolve target
Resolve slug once via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)"`.
Use the current git repository root as the target root. If there is no git repository,
use the current working directory and state the degraded scope.

## Step 2 — Run deterministic health command
Run:
`bun ${CLAUDE_PLUGIN_ROOT}/skills/health/scripts/health.ts <slug> <repoRoot>`.

Consumer contract:
- stdout is JSON with `{json, markdown, report}`.
- missing test/typecheck/lint command is a `SKIP` item, not a process failure.
- failing test/typecheck/lint command is a `FAIL` item in the report.
- unsupported runtime degrades structural scan; do not claim full coverage.

## Step 3 — Present report
Show:
- report file paths
- check status summary
- orphan/test-only/unknown counts
- factual trend vs the previous run (`## Trend`: check status changes + count deltas; facts only, no score)
- next step: `/review` audit can consume the latest health report.

No code edits. No design-doc edits. No status transition.

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/skills/learn/scripts/log.ts <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
