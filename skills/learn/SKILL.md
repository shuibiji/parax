---
name: learn
description: |
  Learnings query/maintenance interface over learnings.jsonl. Browse / search /
  stats / export / prune. The read side of the cross-session learning loop that
  reflect writes. Not a pipeline phase.
  Use when asked to "search learnings", "what have we learned", "prune learnings".
allowed-tools:
  - Bash
  - Read
triggers:
  - search learnings
  - what have we learned
  - 查经验 / 清理经验
preamble-tier: 1
metadata:
  sf-type: auxiliary
  sf-module: learn
  version: "1.0.0"
---

<!-- PREAMBLE (tier 1) -->
<!-- preamble:env -->
Resolve the project slug ONCE at entry: `slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")` and reuse it for every per-project store path (profile/timeline/learnings under projects/{slug}/).
Voice: lead with the point, concrete, no AI-vocab. Completion status: DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT.
<!-- /PREAMBLE -->

Query and maintain the project's learnings store. reflect (and each skill's capture
step) writes it; this reads/maintains it.

## Core Principles
- Read-side only: search, stats, export, prune, browse — never writes directly
  (log is the write path, used by reflect via schema-validated append).
- Effective confidence: records decay over time (recent + verified = higher weight);
  prune drops stale/low-confidence entries automatically.
- Top-N by relevance: the on-disk store can be large; only the most relevant entries
  load into context (no context bloat).

## Usage Scope
- Query past learnings before starting a new initiative (/plan, /implement) —
  "Prior learning applied" when a match informs a step.
- Maintenance: prune stale records, export a markdown digest, view stats.
- Not applicable: writing new learnings (that is reflect's capture step); reading
  learnings as the sole decision basis (they inform, not dictate).

## Task Routing
- Called by: user directly (`/learn`); every pipeline skill via _Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/skills/learn/scripts/search.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step. placeholder
  (loads relevant entries at skill start).
- Does NOT call other SF skills.
- Writes: reflect (via sf-learnings-log.ts in its capture step). learn does not write.

## Module Index
- skills/learn/scripts/search.ts — learnings CLI (search/stats/export/prune/log)
- lib/file-helpers.ts — JSONL read/write helpers (shared)
- lib/learnings-types.ts — Learning type/source/confidence types (shared)
- skills/learn/SKILL.md.tmpl — this template

## Trigger Mechanism
- Manual: user types `/learn` or trigger phrases (search learnings / what have we learned / 查经验).
- Automatic: _Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/skills/learn/scripts/search.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step. placeholder injected into every tier≥2 skill, loading
  top-N relevant learnings at skill start (pipeline skills + health).

## File Structure
```
skills/learn/
├── SKILL.md.tmpl          — template source
├── SKILL.md               — built artifact
└── scripts/
    └── search.ts           — learnings CLI (search/stats/export/prune/log)
lib/file-helpers.ts         — shared JSONL helpers
lib/learnings-types.ts      — shared Learning types
```
bin/sf-learnings-search.ts is removed — the script now lives under skills/learn/scripts/.

## On-demand Loading
Follows Agent Skills progressive disclosure (agentskills.io/specification):
1. Metadata tier (~100 tokens): name + description loaded at startup
2. Instructions tier (<5000 tokens): this SKILL.md body, loaded when skill activates
3. Resources tier: scripts/search.ts spawned on demand; lib/*.ts read on demand

SF extension: preamble-tier:1.

## Resource Layering
- Script layer: skills/learn/scripts/search.ts + lib/{file-helpers,learnings-types}.ts
  (machine judgment — effective confidence computation, schema validation, JSONL I/O).
- Template layer: skills/learn/SKILL.md.tmpl (LLM guidance — parse mode, dispatch, present).
- External dependency: none — operate on the local learnings.jsonl file only.

## Script Fallback
scripts/search.ts exit codes + degrade:
- exit 0: successful search/stats/export/prune/log (results on stdout).
- invalid sub-command → exit 1 (stderr message, no stdout data).
- missing learnings file → search/stats/export return empty result (not an error); prune returns {kept:0, removed:0}.
- schema-validated log: invalid input → non-zero exit, nothing appended.

## Step 1 — Parse mode (default browse)
browse / search / stats / export / prune.

## Step 2 — Dispatch (`bun ${CLAUDE_PLUGIN_ROOT}/skills/learn/scripts/search.ts <sub> <slug> [arg]`; file missing = empty, F1)
- search `<slug> <query>` → JSON (query + type filter + effective confidence + limit)
- stats `<slug>` → JSON: count, by-type distribution, confidence overview
- export `<slug>` → markdown digest on stdout
- prune `<slug>` → JSON `{kept,removed}` (drop stale/low effective-confidence, rewrite the file)
- log `<slug> <json>` → schema-validated append (write side; reflect uses this)

## Step 3 — Present
When a match informs a step elsewhere, note "Learning applied". On-disk size never
bloats context — only top-N relevant ever load.
