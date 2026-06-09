---
name: careful
description: |
  Safety guard. Before every Bash command, inspect for destructive patterns
  (rm -rf, DROP TABLE, force push, git reset --hard, kubectl/docker delete) and
  ask the user to confirm (soft, may proceed). Always active once installed.
  Use when asked to "be careful", "safety mode", "prod mode", 小心一点.
allowed-tools:
  - Bash
triggers:
  - be careful
  - safety mode / prod mode
  - 小心一点 / 安全模式
preamble-tier: 1
metadata:
  sf-type: auxiliary
  sf-module: careful
  version: "1.0.0"
---

<!-- PREAMBLE (tier 1) -->
<!-- preamble:env -->
Resolve the project slug ONCE at entry: `slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")` and reuse it for every per-project store path (profile/timeline/learnings under projects/{slug}/).
Voice: lead with the point, concrete, no AI-vocab. Completion status: DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT.
<!-- /PREAMBLE -->

A safety guard, not a pipeline phase. Every Bash command is inspected; destructive
patterns prompt a confirmation the user can accept. careful = ask (soft); freeze = deny (hard).

## Enforcement (runs on every Bash via the plugin hook in `hooks/hooks.json`)
The plugin registers a PreToolUse(Bash) hook → `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-hook.ts careful-check`,
which parses the hook JSON and calls `checkCareful` (lib/write-guard.ts):
- no command / non-Bash → PASS (`{}`)
- matched destructive pattern → `{ permissionDecision: "ask", message }` (user may proceed)
rm -rf only passes for build-artifact whitelist (node_modules/dist/.next/build/...); any real
path, `..`, or shell operator → ask. `--force-with-lease` is not flagged.

Implementation note: `sf-hook.ts` + `safety.ts` stay minimal — no heavy engine import (this
runs once per command). How to disable: remove the matching PreToolUse entry from `hooks/hooks.json`.
