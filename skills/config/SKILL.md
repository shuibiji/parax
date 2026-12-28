---
name: config
description: |
  View or change ParaX preferences, review routes, concurrency and current project settings in chat.
argument-hint: "[number|key [value] | command | branch status | branch configure <json>]"
allowed-tools:
  - Bash
  - AskUserQuestion
when_to_use: |
  Use for ParaX settings, review routing or branch policy.
metadata:
  version: "1.0.0"
---
<!-- AUTO-GENERATED from config/SKILL.md.tmpl — do not edit directly -->
<!-- Regenerate: Run PARAX_HOST=claude bun run build with the original build options, omitting --dry-run. -->

# /parax:config

Keep cwd, state root and project identity. Never launch the terminal editor. In `PARAX_SESSION_KIND=spawned` or view-only sessions, display only: no questions or writes. Never write on cancellation, ambiguity, no answer, incomplete input or prohibited writes.

## Choose one path

- Full command: run directly, no popup. Preserve argv including errors, help, unknown commands and extra arguments. Exception: `review H` alone for a known host is a bare key. For clear natural language or `<number|key> <value>`, use the inventory to map exactly one unambiguous allowed action. No confirmation. Quote operands as data in argv (`"$@"`) or stdin. Never eval user text. Write once, never retry. Relay stdout, stderr and exit code.
- Bare number or key: read the inventory and ask exactly one native question for that item only. Include key, current value, source and choices. Use AskUserQuestion (including MCP, max four options) on Claude, `request_user_input` on Codex, `ask_question` on AGY. Offer concurrency 1/2/4/8 plus built-in Other, not a fifth option. For review offer either other host (follow) or reset; accept a complete choice from the target catalog, no follow-up. If absent, over capacity, unsupported or definitely not shown, list all choices once in text and wait. If shown or delivery is uncertain, wait without repeating.
- No arguments: zero popups. Show all 18 rows in this order in your reply, one line each: `number. key | current | source | values` (literal fields; list all options). Include rules as counts. Use each bracketed heading on its own line:
  [Global] 1..8, 18. monitor_enabled (default false; auto-open parax monitor for managed tasks where supported; manual use stays available)
  [Routes] 9..11
  [Project] 12..17
  In a worktree also run status and show effective base, naming and protected patterns. Outside, show 1..11 and 18 normally and mark 12..17 as requiring a Git working tree. If interactive and writable, end with: Reply with `<number|key> <value>` to change it directly, or just `<number|key>` for that item's options.

## Inventory

```bash
bun -e 'const { currentConfigMenuSpecs } = await import(process.argv.at(-1)); console.log(JSON.stringify(currentConfigMenuSpecs()))' "${PARAX_ROOT}/lib/config/store.ts"
```

Use the returned scope, action and values. For set items also offer reset. Map auto or inherit to null, and clear only the selected rules, pattern or extra list. Never send a bare key to the CLI. `skip_eng_review` skips prompts and the Dashboard gate. Autoplan still runs engineering review.

## Commands

`list` and `defaults` cover seven keys, including `api_recovery_enabled` and `external_reviews`. `get KEY`, `is-set KEY`, `set KEY VALUE` and `reset KEY` (remove override) accept only these seven keys. False or silent output can succeed on exit 0. `show [--agent H] [--json]`, `review H --reset`, `review H T [M [E]]` (distinct hosts), `refresh [H|all]`, `concurrency [N]` (positive integer, omit to read).
Choose M from the target tool's catalog and E from that model's listed levels. Omit either to Follow tool. Without a selected model or listed levels, omit E. Use `show --agent T --json` to inspect candidates. Saving a route fills uninitialized catalogs. An explicit refresh changes only the requested catalogs, clears retired choices and keeps the previous data on failure.

Run only the matching line. For `careful-patterns` replace `get --global` with the exact `get|set|clear` and `--global|--project`; never infer scope. Pass replacement rules verbatim on stdin through EOF. Global commands need no Git. For `--project` prefix the command with the same worktree guard as item 16.

```bash
bun "${PARAX_ROOT}/bin/parax-config.ts" list "$@"
bun "${PARAX_ROOT}/bin/parax-config.ts" defaults "$@"
bun "${PARAX_ROOT}/bin/parax-config.ts" get "$@"
bun "${PARAX_ROOT}/bin/parax-config.ts" is-set "$@"
bun "${PARAX_ROOT}/bin/parax-config.ts" set "$@"
bun "${PARAX_ROOT}/bin/parax-config.ts" reset "$@"
bun "${PARAX_ROOT}/bin/parax-config.ts" careful-patterns get --global
bun "${PARAX_ROOT}/bin/parax-config.ts" show "$@"
bun "${PARAX_ROOT}/bin/parax-config.ts" review "$@"
bun "${PARAX_ROOT}/bin/parax-config.ts" refresh "$@"
bun "${PARAX_ROOT}/bin/parax-config.ts" concurrency "$@"
```

## Current project

Require a Git working tree for every project operation including project rules. Outside or bare, explain and stop that operation. Report other Git or read errors; retain valid results. Accept only `branch status` or `branch configure <JSON object>` without selectors. Status returns JSON; exit 3 means unknown base, keep known fields.

```bash
tree=$(LC_ALL=C git rev-parse --is-inside-work-tree) || exit $?
if [ "$tree" = true ]; then
  bun "${PARAX_ROOT}/bin/parax-branch-guard.ts" status
else
  printf '%s\n' 'Project settings require a Git working tree.' >&2
  exit 1
fi
```

For bare 12 or 15 only, load local choices even on detached HEAD:

```bash
tree=$(LC_ALL=C git rev-parse --is-inside-work-tree) || exit $?
[ "$tree" = true ] || exit 1
bun -e 'const {localBranches}=await import(process.argv.at(-1)); console.log(JSON.stringify(localBranches(process.cwd())))' "${PARAX_ROOT}/lib/safety/branch-guard.ts"
```

Single base or multiple additional protections. Allow typed names or clearing even if empty. Include stored extras and globs. Write only the complete additional list, never built-ins or status. For 13/14 replace `branch_naming` as `{mode,pattern?}`: preserve the other field, use effective mode for pattern alone, omit cleared pattern. Top-level `null` clears a whole override. Bind at least one selected field or the exact direct JSON as quoted PATCH; send only via stdin. Report `changed`, `path`, `settings`; on failure make no claim about saved state.

```bash
tree=$(LC_ALL=C git rev-parse --is-inside-work-tree) || exit $?
if [ "$tree" = true ]; then
  printf '%s' "$PATCH" | bun "${PARAX_ROOT}/bin/parax-branch-guard.ts" configure
else
  printf '%s\n' 'Project settings require a Git working tree.' >&2
  exit 1
fi
```

For 16 bind PROJECT to the returned slug and ACTION to `bootstrap-decline` (true) or `bootstrap-clear` (false):

```bash
tree=$(LC_ALL=C git rev-parse --is-inside-work-tree) || exit $?
[ "$tree" = true ] || exit 1
PARAX_STATE_ROOT="${PARAX_STATE_ROOT:-$HOME/.parax}" PARAX_PROJECT_SLUG="$PROJECT" bun "${PARAX_ROOT}/bin/parax-design.ts" audit "$ACTION"
```
