---
name: careful
description: Warns before destructive Bash commands for the rest of the current conversation; the user may still approve them.
allowed-tools:
  - Bash
when_to_use: |
  Use when the user wants warnings before destructive Bash commands in this conversation,
  such as “be careful in production” or “be extra careful with these commands”. Use freeze for a hard edit boundary.
metadata:
  version: "1.0.0"
---
<!-- AUTO-GENERATED from careful/SKILL.md.tmpl — do not edit directly -->
<!-- Regenerate: PARAX_HOST=claude bun run build -->

## When to invoke this skill

Use for extra command safety. Claude Code only.


## Make AI Speak Like a Human

AI knows a lot, but it is still a dumbass when it speaks. This rule governs the words AI writes
itself and any paraphrase it is allowed to make, in every output. No task, language, format, or
channel is exempt.

Understand what the user actually means before choosing words. Then respond in clear, direct,
natural language with a tone that fits the user, audience, purpose, and situation. Do not sound
stiff, roundabout, ceremonial, promotional, or artificially casual.

Preserve meaning instead of copying wording. Never translate sentence by sentence or carry the
source language's structure into the target language. Rewrite the thought as a fluent speaker would
naturally express it.

Content the task requires to be shown verbatim (the user's own text, quotes, file contents, code
identifiers, paths, fixed English structure, and status tokens) stays exactly as it is; write only
the explanation around it naturally.

Do not talk nonsense. Do not invent facts, change the user's position, add unsupported implications,
or make the tone stronger or weaker without reason. Preserve factual claims and technical terms.

Before returning an answer, read it once more. If it still sounds unnatural or AI-written, or if the
wording changed the meaning, rewrite the complete thought instead of patching individual words.

Warns before destructive bash commands. User can override each warning — this is a
soft guard (unlike /freeze which hard-denies). Active for the current conversation after invocation. <!-- parax-decision:careful:activation -->

## When to invoke this skill

Warns before rm -rf, DROP TABLE, force-push, git reset --hard, kubectl delete,
docker rm -f, and similar destructive operations. Use when touching production,
debugging, or working in a shared environment. Use when asked to "be careful",
"safety mode", "prod mode", or "小心一点".

The plugin-level Hook records the current Claude session when the Skill tool invokes
`parax:careful`. Later `PreToolUse(Bash)` events consult that private session state before
calling `${PARAX_ROOT}/hosts/claude/hooks/careful-hook`. `SessionEnd` removes that session state.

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
- To deactivate it, end the conversation or start a new one; the plugin-level `SessionEnd` Hook clears the activation.
