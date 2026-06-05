---
name: learn
version: 1.0.0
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
---

<!-- PREAMBLE (tier 1) -->
<!-- preamble:env -->
Detected env (runtime/branch/repo-mode/slug) is obtained via src/bin/ commands (e.g. sf-slug).
Voice: lead with the point, concrete, no AI-vocab. Completion status: DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT.
<!-- /PREAMBLE -->

Query and maintain the project's learnings store. reflect (and each skill's capture
step) writes it; this reads/maintains it.

## Step 1 — Parse mode (default browse)
browse / search / stats / export / prune.

## Step 2 — Dispatch (`src/learnings.ts`; file missing = empty, F1)
- browse → `loadLearnings` (dedup key+type latest), sorted, show recent N
- search `--query KW [--type T]` → `searchLearnings` (query + type filter + effective confidence + limit)
- stats → count, by-type distribution, confidence overview
- export → write a markdown digest
- prune → `pruneLearnings` (drop stale/low effective-confidence), rewrite the file

## Step 3 — Present
When a match informs a step elsewhere, note "Learning applied". On-disk size never
bloats context — only top-N relevant ever load.
