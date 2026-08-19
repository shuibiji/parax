---
name: careful
description: |
  Safety guard. Before every Bash command, inspect for destructive patterns
  (rm -rf, DROP TABLE, force push, git reset --hard, kubectl/docker delete) and
  ask the user to confirm (soft, may proceed). Active for the current conversation after invocation.
  Use when asked to "be careful", "safety mode", "prod mode", 小心一点.
allowed-tools:
  - Bash
triggers:
  - be careful
  - safety mode / prod mode
  - 小心一点 / 安全模式
hooks:
  PreToolUse:
    - matcher: "Bash"
      hooks:
        - type: command
          command: "${PARAX_ROOT}/hosts/claude/hooks/careful-hook"
          statusMessage: "Checking for destructive commands..."
metadata:
  version: "1.0.0"
---
<!-- AUTO-GENERATED from careful/SKILL.md.tmpl — do not edit directly -->
<!-- Regenerate: PARAX_HOST=claude bun run build -->

Warns before destructive bash commands. User can override each warning — this is a
soft guard (unlike /freeze which hard-denies). Active for the current conversation after invocation. <!-- parax-decision:careful:activation -->

## When to invoke this skill

Warns before rm -rf, DROP TABLE, force-push, git reset --hard, kubectl delete,
docker rm -f, and similar destructive operations. Use when touching production,
debugging, or working in a shared environment. Use when asked to "be careful",
"safety mode", "prod mode", or "小心一点".

The hook is registered in this skill's frontmatter `hooks` field:
`PreToolUse(Bash)` → `${PARAX_ROOT}/hosts/claude/hooks/careful-hook`.
After /careful is invoked, it fires on every Bash command for the rest of this conversation.

## What's protected

| Pattern | Risk |
|---------|------|
| `rm -rf` / `rm -r` / `rm --recursive` / `rm --force` (non-whitelist targets) | Recursive delete |
| `DROP TABLE` / `DROP DATABASE` / `DROP SCHEMA` / `TRUNCATE` | Data loss |
| `git push --force` / `-f` (excluding `--force-with-lease`) | History rewrite |
| `git reset --hard` | Uncommitted work loss |
| `git checkout .` / `git restore .` | Uncommitted work loss |
| `kubectl delete` | Production impact |
| `docker rm -f` / `docker container rm` / `docker rmi -f` / `docker system prune` / `docker volume rm` / `docker network rm` | Container/image/volume loss |

## Safe exceptions

These are allowed without warning:
- `rm -rf node_modules` / `.next` / `dist` / `build` / `.turbo` / `coverage` / `__pycache__` / `.cache` / `target`

## How it works

The hook script (`hosts/claude/hooks/careful-hook.ts`) reads the Bash command from
the hook JSON payload, then calls `checkCareful()`:

- no command / empty → `{}` (PASS, silent)
- matched destructive pattern → `{ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask", permissionDecisionReason: "..." } }` (warn, user can proceed)
- build-artifact whitelist match → `{}` (PASS, no warning)
- unparseable command → `{}` (PASS, fail-open — never block normal work)

The enforcement logic is pure — all checks live in `hosts/claude/hooks/careful-hook.ts`. The hook script
is a thin wrapper that handles JSON I/O and delegates to the shared library.

## Notes

- `--force-with-lease` is intentionally NOT flagged (safe git pattern).
- Commands containing `..` or shell operators (`&&`/`||`/`;`) with rm → conservative: warn.
- To deactivate it, end the conversation or start a new one; this skill's hook is session-scoped.
