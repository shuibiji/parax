---
name: config
description: |
  Use this to view or change global ParaX settings and the current project's branch policy in this session.
argument-hint: "[list|get|set|reset|defaults|is-set … | branch status | branch configure <json>]"
allowed-tools:
  - Bash
  - AskUserQuestion
when_to_use: |
  Use when the user wants to inspect, change, or reset ParaX settings or the current project's branch policy.
metadata:
  version: "1.0.0"
---
<!-- AUTO-GENERATED from config/SKILL.md.tmpl — do not edit directly -->
<!-- Regenerate: Run PARAX_HOST=claude bun run build with the original build options, omitting --dry-run. -->


# /parax:config

Run explicit `/parax:config` requests directly without a menu or reconfirmation. With no arguments, show settings and ask in chat. Never launch the terminal editor. Keep the caller's working directory, state root and project slug. Never write during inspection or when writes are prohibited.

## Global commands

Use `list`, `defaults`, `get KEY`, `is-set KEY`, `set KEY VALUE`, `reset KEY`, `show [--agent H] [--json]`, `review H --reset`, `review H T [M [E]]`, `review H T --effort E`, `refresh [H|all]` or `concurrency [N]` (omit N to read). H and T are distinct hosts. Aliases: `api_recovery_enabled` for `claude_api_recovery`, `external_reviews` for `codex_reviews`.

Run only the matching line. Bind operands as `"$@"`, quoting each as data. Never evaluate user text. Preserve exact argv, including missing or extra arguments. Pass help and unknown commands unchanged to the same CLI. No Git required.

For `careful-patterns <get|set|clear> <--global|--project>`, replace the example `get --global` with the user's exact operands. Never infer a scope. The CLI requires one: `--global` (current user) or `--project` (project in the working directory). `get` prints rules, `set` replaces them from stdin through EOF including newlines, and `clear` empties them. These rules are outside the six keys and menu.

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

Relay output, errors and exit codes. Never retry writes. `list` shows all six effective values and sources; `defaults` shows defaults. Direct commands include `routing_declined`. `is-set` may return `false` successfully. A silent set or reset succeeds on exit 0. Reset removes the override.

## Current project

Accept `/parax:config branch status` or `/parax:config branch configure <JSON object>`. For other branch syntax, show these two forms and stop. Do not forward project selectors or other actions. Use these same blocks for direct commands and menu choices.

```bash
tree=$(LC_ALL=C git rev-parse --is-inside-work-tree) || exit $?
if [ "$tree" = true ]; then
  bun "${PARAX_ROOT}/bin/parax-branch-policy.ts" status
else
  printf '%s\n' 'Project settings require a Git working tree.' >&2
  exit 1
fi
```

Outside a Git working tree, omit project choices; on a direct project request explain where to run it. Report any other Git error as returned. For `status`, return the JSON: exit 0 means the base is known; exit 3 with JSON means the base is unknown. Keep the known policy fields in either case.

For `configure`, include at least one project field. Bind the complete JSON text after the action as one shell-quoted data value, `PATCH`. Send it to stdin and close the pipe. For example, `branch configure {"base_branch":"trunk"}` sets the base; `branch configure {"base_branch":null}` clears the override. Do not pass the JSON as an argument or a filename.

```bash
tree=$(LC_ALL=C git rev-parse --is-inside-work-tree) || exit $?
if [ "$tree" = true ]; then
  printf '%s' "$PATCH" | bun "${PARAX_ROOT}/bin/parax-branch-policy.ts" configure
else
  printf '%s\n' 'Project settings require a Git working tree.' >&2
  exit 1
fi
```

Use the returned `path` and the `settings` saved by this operation; `changed: false` means no change. On failure, report the actual error and exit code, without claiming the write took effect or the old state was preserved.

## No arguments

Show the current settings before asking a question. Read the five public global settings from the installed module:

```bash
bun -e 'const { currentInteractiveConfigSpecs } = await import(process.argv.at(-1)); console.log(JSON.stringify(currentInteractiveConfigSpecs()))' "${PARAX_ROOT}/bin/parax-config.ts"
```

Run the project status block as well. **Tell the user** each returned global label or key, its current value and source (`set` or `default`). In a working tree also show the effective naming mode and pattern if present, base, and protection policy. These are effective values, not a list of stored overrides. Tool output alone does not show the settings to the user. If one read fails, report its error and continue with the other scope. If the user only wants to inspect or writes are prohibited, stop after the display without opening a menu.

If `PARAX_SESSION_KIND=spawned`, stop after displaying the settings. In a spawned session, leave any missing choice pending without asking in chat or changing any settings. Otherwise, ask which setting and action the user wants. Group choices by scope or setting to fit the host. On Claude use the available AskUserQuestion tool (including its host-exposed MCP form); on Codex use `request_user_input`; on AGY use `ask_question`. In an interactive session, if the tool is absent or its call failed before showing the question, present the same choices in text and wait for the user's reply. If it showed the question or delivery is uncertain, leave it pending. Text replies can supply a value or a complete list. Cancellation, no answer, view-only, or an incomplete choice makes no change.

After an explicit, complete choice, run the corresponding command **once**:

- Global: use the selected key and one of its returned `values`, or reset that key to its default. Do not offer hidden keys in the menu.
- Project: send only the chosen top-level field. `base_branch` takes a branch name; `branch_naming` takes `{mode,pattern?}` with `ask` or `smart`; `protected_branches` takes the complete additional list. A naming object or list replaces the whole item. Carry forward the current pattern when changing only the mode and the user wants to keep it. Use top-level `null` to remove an override. Omitted fields stay in place. Never write back the status object or use its built-in protection patterns as the user's list.
