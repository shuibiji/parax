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

## Step 1 — Parse mode (default browse)
browse / search / stats / export / prune.

## Step 2 — Dispatch (`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-search.ts <sub> <slug> [arg]`; file missing = empty, F1)
- search `<slug> <query>` → JSON (query + type filter + effective confidence + limit)
- stats `<slug>` → JSON: count, by-type distribution, confidence overview
- export `<slug>` → markdown digest on stdout
- prune `<slug>` → JSON `{kept,removed}` (drop stale/low effective-confidence, rewrite the file)
- log `<slug> <json>` → schema-validated append (write side; reflect uses this)

## Step 3 — Present
When a match informs a step elsewhere, note "Learning applied". On-disk size never
bloats context — only top-N relevant ever load.
