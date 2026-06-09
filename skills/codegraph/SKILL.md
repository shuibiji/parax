---
name: codegraph
description: |
  Code structure fact accelerator over the external codegraph MCP
  (npx @colbymchenry/codegraph). Provides deterministic callers/callees/
  impact/file-tree facts for architecture audit, coupling analysis, and
  pre-refactor exploration. Use when asked to "explore code structure",
  "find dependencies", "check impact", or when plan/tech-review/review
  need code facts.
allowed-tools:
  - Bash
  - Read
triggers:
  - codegraph
  - code structure
  - explore code
preamble-tier: 2
metadata:
  sf-type: adapter
  sf-module: codegraph
  version: "1.0.0"
compatibility:
  requires: codegraph MCP (npx @colbymchenry/codegraph), .codegraph/ index
---

<!-- PREAMBLE (tier 2) -->
<!-- preamble:env -->
Resolve the project slug ONCE at entry: `slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")` and reuse it for every per-project store path (profile/timeline/learnings under projects/{slug}/).
Voice: lead with the point, concrete, no AI-vocab. Completion status: DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT.
Routing: pipeline DAG + gate order owned by lib/skill-routing.ts. On high-risk ambiguity, stop and ask (2-3 options).
Routing setup (first run, once per project): if the project root CLAUDE.md has no `## Skill routing` AND no marker file `~/.strictest-father/projects/{slug}/routing-declined` exists, offer (AskUserQuestion) to add the routing block — on accept append `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-routing-block.ts` output to ./CLAUDE.md (optionally git add+commit), on decline `touch` the marker. Skip silently if already present or declined.
Context recovery: on resume, read recent timeline + profile + design docs. AskUserQuestion = decision brief.
<!-- /PREAMBLE -->

A soft MCP adapter, not a pipeline phase. Wraps the external codegraph MCP
for deterministic code structure facts. Present output verbatim; do not summarize.

## Core Principles
- codegraph is a structure-fact accelerator, not a judge. It provides
  "who calls what" and "what breaks if I change this" — it does not render
  architecture verdicts.
- Prefer codegraph when available; degrade to Read/grep when unavailable;
  never block the pipeline.
- Edges are approximate — cross-file resolution is language-dependent and
  below 100% for most languages (TypeScript ~95.8% per codegraph's published
  benchmark; lowest is Liquid at 73.8%). Synthesized edges are marked
  provenance:heuristic — treat as clues, not proof.
- Source code from codegraph_explore is Read-equivalent (read from disk
  byte-for-byte). Do NOT Read files codegraph already showed.

## Usage Scope
Applies by type (depth varies, not presence):

  new:
    plan Step 2 — check for existing implementations to reuse (shallow)
    plan-review D0 — confirm no reinvention (shallow)
    tech-review S1/S2 — architecture review of new code (medium)

  change:
    plan Step 2 — find what to change and who depends on it (medium)
    plan-review D0 — direction-vs-existing conflicts (medium)
    tech-review S1/S2 — impact on existing architecture (medium)
    case-review Step 2 — current behavior baseline for scenarios (medium)
    implement Step 2/3 — code entry points and structure (medium)
    review — changed-code structure review (medium)

  refactor:
    All of the above, deeper:
    case-review — characterization/invariant scenarios (deep)
    implement — baseline + refactor sequencing (deep)
    tech-review — before/after coupling comparison (deep)

  audit (no design doc):
    /health → /review audit: codegraph provides structure facts as input
    to A/B/C classification.

  user-direct:
    /codegraph for free exploration (explore|search|callers|callees|impact|node|files)

Not applicable:
  - Requirements documents (codegraph reads code, not requirements)
  - Judging code quality (codegraph gives structure, not aesthetics)
  - Code just written and not yet indexed (codegraph file watcher has ~2s debounce)

## Task Routing
Called by: plan (Step 2), plan-review (D0), tech-review (S1/S2),
  case-review (Step 2, type=change|refactor), implement (Step 2/3,
  type=change|refactor), review (audit mode).
User can invoke /codegraph directly.
codegraph does NOT call other SF skills.
Decoupled from /codex — both are independent external-tool adapters
sharing only lib/external-check.ts types.

## Module Index
- skills/codegraph/scripts/check.ts — probe (db existence + freshness + language)
- skills/codegraph/references/tool-outputs.md — real tested output examples for all 7 tools
- lib/external-check.ts — shared types (CheckResult/CHECK_RESULT, shared with codex)
- skills/codegraph/SKILL.md.tmpl — this template

## Trigger Mechanism
- Manual: user types /codegraph, or mentions "codegraph"/"code structure"/"explore code"
- Automatic: called by 6 pipeline skills at the steps listed in Task Routing
- Bare /codegraph (no args): list the 7 available tools, ask what the user wants to explore
- Agent Skills standard: description field helps LLM auto-detect relevance

## File Structure
skills/codegraph/
├── SKILL.md.tmpl          — template source (what you are reading)
├── SKILL.md               — built artifact (auto-generated by build-skills.ts)
├── scripts/
│   └── check.ts            — probe script
└── references/
    └── tool-outputs.md     — real tested output examples (load on demand)
bin/                        — (none; probe lives under skills/codegraph/scripts/)
test/codegraph-check.test.ts — probe tests
lib/external-check.ts       — shared types (pre-existing, shared with codex)

## On-demand Loading
Follows Agent Skills progressive disclosure (agentskills.io/specification):

1. Metadata tier (~100 tokens): name + description loaded at startup for all skills
2. Instructions tier (<5000 tokens): this SKILL.md body, loaded once when skill activates
3. Resources tier (as needed): scripts/check.ts spawned on demand;
   references/tool-outputs.md read on demand

SF extension: preamble-tier:2 (environment variables + paths live in preamble).

## Resource Layering
- Script layer: skills/codegraph/scripts/check.ts + lib/external-check.ts
  (machine judgment — db/freshness/language, no LLM dependency)
- Template layer: skills/codegraph/SKILL.md.tmpl
  (LLM guidance — which tool to use, how to combine them)
- External dependency: codegraph MCP
  (user-installed via npx @colbymchenry/codegraph; SF does not bundle it)

## Script Fallback
Probe exit codes (skills/codegraph/scripts/check.ts):

| Exit | Condition | Consumer behavior |
|------|-----------|-------------------|
| 0 | db exists + fresh | may use codegraph MCP |
| 1 | .codegraph/ missing or db not found | warn; fallback to Read/grep |
| 2 | db exists but behind the working tree (a source file is newer than the index) | warn "run codegraph sync"; use with caution |

The probe reports `languages` (detected grammars) for information only; it does
not judge whether the project's language is covered. An unsupported language
degrades naturally at query time (codegraph MCP returns empty results → fall
back to Read/grep), so the probe does not emit a separate verdict for it.

All non-zero exits are ADVISORY — the probe never blocks the pipeline (Constraint C1).
JSON: {available, exitCode, reason, dbExists, stale, languages}.

Degrade paths:
  - No .codegraph/ → prompt: run codegraph init; fallback to Read/grep
  - Stale index (a source file newer than the index) → prompt: run codegraph
    sync; use existing data (not broken). Note: mtime-based heuristic — it does
    not catch file deletions or mtime-preserving edits (touch -r, archive
    extraction); submodule-internal files are not inspected.
  - codegraph MCP tools absent from session (not installed / startup latency)
    → natural degrade to Read/grep (agent default behavior)
  - Incomplete results (cross-file resolution <100%)
    → treat as clues; cross-verify critical call relationships with Read/grep
  - MCP startup latency (~2–3s): MCP may not be ready on first turn
    → first-turn miss → degrade; retry codegraph_status on subsequent turns

---

## Step 0 — Probe
Run `bun ${CLAUDE_PLUGIN_ROOT}/skills/codegraph/scripts/check.ts [root]`.
This is the single scripted authority for codegraph availability.
Consume the exit code per the Script Fallback table above.
Never block the pipeline on probe result — all non-zero exits are advisory.

## Step 1 — Tool quick reference

| Tool | Purpose | Use when |
|------|---------|----------|
| explore | Source code by symbol/file, grouped by file; blast radius + flow | "How does this work?" — PRIMARY, call FIRST |
| node | Full body + signature + trail for ONE symbol; all overloads | After explore, need one symbol's complete source |
| callers | Who calls this symbol (list: name, file:line) | Find coupling IN |
| callees | What this symbol calls (list: name, file:line) | Find coupling OUT |
| impact | What changing this symbol affects (file-level groups) | Pre-refactor blast radius |
| search | Symbol locations by name (file:line, may include signature) | Find where something is defined |
| files | Directory tree with language + symbol counts per file | Global project overview |

For detailed output examples, read references/tool-outputs.md.

Note: codegraph_explore returns Read-equivalent source — do NOT Read files
it has already shown. If explore shows a file, treat it as already read.

## Step 2 — Scenario recipes

Explore existing code:
  explore (overview) → node (deep-dive key functions) → callers/callees (dependencies)

Pre-refactor assessment:
  impact (blast radius) → callers (who depends on it) → explore (read related code)

Architecture audit:
  files (global tree) → callers/callees (find high fan-in/fan-out hotspots)
  → explore (read the hotspots)

Duplicate check (plan-review D0):
  search (by name) → explore (read candidates) → callers (verify actually used)

## Step 3 — As a called skill
Call codegraph_status to confirm MCP is available.
Unavailable → return "unavailable"; caller degrades (do NOT halt caller).
Available → select tools per scenario recipe → present output verbatim.

After presenting output, add one limitation note (from codegraph's own docs):
"Edges are approximate (cross-file resolution <100% for TypeScript).
Dynamic dispatch, reflection, and DI may miss edges. Cross-verify critical
call relationships with Read/grep."

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-log.ts log <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
