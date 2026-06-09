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
hooks:
  PreToolUse:
    - matcher: "Bash"
      hooks:
        - type: command
          command: "bun ${CLAUDE_PLUGIN_ROOT}/skills/careful/scripts/check-careful.ts"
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

Warns before destructive bash commands. User can override each warning — this is a
soft guard (unlike /freeze which hard-denies). Always active once installed.

## When to invoke this skill

Warns before rm -rf, DROP TABLE, force-push, git reset --hard, kubectl delete,
docker rm -f, and similar destructive operations. Use when touching production,
debugging, or working in a shared environment. Use when asked to "be careful",
"safety mode", "prod mode", or "小心一点".

The hook is registered in this skill's frontmatter `hooks` field:
`PreToolUse(Bash)` → `bun ${CLAUDE_PLUGIN_ROOT}/skills/careful/scripts/check-careful.ts`.
It fires on every Bash command automatically — no need to keep the skill loaded.

## What's protected

| Pattern | Risk |
|---------|------|
| `rm -rf` / `rm -r` / `rm --recursive` (non-whitelist targets) | Recursive delete |
| `DROP TABLE` / `DROP DATABASE` / `TRUNCATE` | Data loss |
| `git push --force` / `-f` (excluding `--force-with-lease`) | History rewrite |
| `git reset --hard` | Uncommitted work loss |
| `git checkout .` / `git restore .` | Uncommitted work loss |
| `kubectl delete` | Production impact |
| `docker rm -f` / `docker system prune` / `docker rmi -f` | Container/image loss |

## Safe exceptions

These are allowed without warning:
- `rm -rf node_modules` / `.next` / `dist` / `build` / `.turbo` / `coverage` / `__pycache__` / `.cache` / `target`

## How it works

The hook script (`skills/careful/scripts/check-careful.ts`) reads the Bash command from
the hook JSON payload, then calls `checkCareful()` in `lib/write-guard.ts`:

- no command / empty → `{}` (PASS, silent)
- matched destructive pattern → `{ permissionDecision: "ask", message: "..." }` (warn, user can proceed)
- build-artifact whitelist match → `{}` (PASS, no warning)
- unparseable command → `{}` (PASS, fail-open — never block normal work)

The enforcement logic is pure (unit-tested via `lib/write-guard.ts`). The hook script
is a thin wrapper that handles JSON I/O and delegates to the shared library.

## Notes

- `--force-with-lease` is intentionally NOT flagged (safe git pattern).
- Commands containing `..` or shell operators (`&&`/`||`/`;`) with rm → conservative: warn.
- To disable: remove the `PreToolUse` entry from the `hooks` field in this skill's frontmatter.
