---
name: unfreeze
description: |
  Lift the directory freeze set by /freeze. Deletes the state file; takes effect
  immediately. Idempotent (no active freeze = no-op).
  Use when asked to "unfreeze", "unlock dir", 解冻, 取消冻结.
allowed-tools:
  - Bash
  - Read
triggers:
  - unfreeze / unlock dir
  - 解冻 / 取消冻结
preamble-tier: 1
metadata:
  sf-type: auxiliary
  sf-module: unfreeze
  version: "1.0.0"
---

<!-- PREAMBLE (tier 1) -->
<!-- preamble:env -->
Resolve the project slug ONCE at entry: `slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")` and reuse it for every per-project store path (profile/timeline/learnings under projects/{slug}/).
Voice: lead with the point, concrete, no AI-vocab. Completion status: DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT.
<!-- /PREAMBLE -->

Lift the write-freeze. Idempotent.

## Step 1 — Read state
Read `freeze-dir.txt` (`lib/store.ts`; missing = empty).

## Step 2 — Lift
No state → "no active freeze, nothing to do" (no-op). Else delete `freeze-dir.txt`
(the enforcement hook then passes all paths). Confirm: lifted, effective immediately.
