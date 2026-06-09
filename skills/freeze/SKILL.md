---
name: freeze
description: |
  Directory write-freeze. Sets a directory boundary; every later Write/Edit
  outside it is hard-denied until /unfreeze. Fail-closed. Always active once set.
  Use when asked to "freeze dir", "lock dir", "restrict writes", 冻结目录.
allowed-tools:
  - Bash
  - Read
  - Write
triggers:
  - freeze dir / lock dir
  - restrict writes
  - 冻结目录 / 只允许改
preamble-tier: 1
metadata:
  sf-type: auxiliary
  sf-module: freeze
  version: "1.0.0"
---

<!-- PREAMBLE (tier 1) -->
<!-- preamble:env -->
Resolve the project slug ONCE at entry: `slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")` and reuse it for every per-project store path (profile/timeline/learnings under projects/{slug}/).
Voice: lead with the point, concrete, no AI-vocab. Completion status: DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT.
<!-- /PREAMBLE -->

Set a directory write-boundary; Write/Edit outside it is hard-denied until /unfreeze.
A safety guard, fail-closed. Note: writes via Bash (echo >, cp, sed -i) are not caught
— stated honestly, not hidden. It can also block the pipeline's own writes (that is the point).

## Step 1 — Set the boundary
Target dir from the message, or ask. Resolve to an absolute path and verify it exists
(node:path resolve + fs.existsSync). Invalid/unresolvable → stop, write nothing.

## Step 2 — Write the state
Write `freeze-dir.txt` (single absolute path) under `~/.strictest-father/` (`lib/store.ts`).
Confirm boundary + the Bash-bypass limit + how to lift.

## Enforcement (every Write/Edit via the plugin hook in `hooks/hooks.json`)
PreToolUse(Write|Edit) → `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-hook.ts freeze-check`
→ `lib/safety.checkFreeze(boundary, filePath, stateFile)`:
no state → PASS; corrupt/`/`/relative boundary → DENY (fail-closed); state file itself → PASS;
inside boundary → PASS; outside → DENY (user cannot override).
