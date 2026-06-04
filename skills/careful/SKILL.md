---
name: careful
version: 1.0.0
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
hooks:
  PreToolUse:
    - matcher: Bash
      command: bun ${CLAUDE_PLUGIN_ROOT}/src/hook-cli.ts careful-check
---

<!-- PREAMBLE (tier 1) -->
<!-- preamble:env -->
Detected env (runtime/branch/repo-mode/slug) is provided by the entrypoint (src/cli.ts).
Voice: lead with the point, concrete, no AI-vocab. Completion status: DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT.
<!-- /PREAMBLE -->

A safety guard, not a pipeline phase. Every Bash command is inspected; destructive
patterns prompt a confirmation the user can accept. careful = ask (soft); freeze = deny (hard).

## Enforcement (runs on every Bash via the frontmatter hook)
`src/hook-cli.ts careful-check` parses the hook JSON, calls `src/safety.checkCareful(command)`:
- no command / non-Bash → PASS (`{}`)
- matched destructive pattern → `{ permissionDecision: "ask", message }` (user may proceed)
rm -rf only passes for build-artifact whitelist (node_modules/dist/.next/build/...); any real
path, `..`, or shell operator → ask. `--force-with-lease` is not flagged.

Implementation note: `hook-cli.ts` + `safety.ts` stay minimal — no heavy engine import (this
runs once per command). How to disable: remove the hook from this skill's frontmatter.
