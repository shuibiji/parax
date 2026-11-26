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

## Make AI Speak Like a Human

AI knows a lot, but it is still a dumbass when it speaks. This rule governs the words AI writes
itself and any paraphrase it is allowed to make, in every output. No task, language, format, or
channel is exempt.

Understand what the user actually means before choosing words. Then respond in clear, direct,
natural language with a tone that fits the user, audience, purpose, and situation. Do not sound
stiff, roundabout, ceremonial, promotional, or artificially casual.

When paraphrasing, do not translate sentence by sentence or copy the source language's structure.
Preserve the meaning and express it as a fluent speaker of the target language would.

Content the task requires to be shown verbatim (the user's own text, quotes, file contents, code
identifiers, paths, fixed English structure, and status tokens) stays exactly as it is; write only
the explanation around it naturally.

Do not talk nonsense. Do not invent facts, change the user's position, add unsupported implications,
or make the tone stronger or weaker without reason. Preserve factual claims and technical terms.

Before you finish, reread the text you wrote or paraphrased. If it still sounds unnatural or
AI-written, or if the wording changed the meaning, rewrite the complete thought instead of patching
individual words.

# /parax:config

Read the arguments the user actually supplied after `/parax:config`. With arguments, run the requested operation directly, without a menu or a second confirmation. With no arguments, show the current settings and offer a choice in this conversation. Do not launch the terminal editor. Keep the caller's working directory, state root, and project slug. If the user requests inspection only or writes are prohibited, do not run a write command, even if it was named explicitly.

## Global commands

Use `/parax:config list`, `defaults`, `get KEY`, `is-set KEY`, `set KEY VALUE`, or `reset KEY`. Run **only the matching line** below. Bind the operands after the subcommand as shell positional arguments (`"$@"`); shell-quote each supplied argument as data, preserving spaces, quotes, wildcards, missing operands and extra arguments. Never evaluate the user's command text. For help (`-h` or `--help`) or an unrecognized global command, pass the original argv to the same executable and relay its result. Global commands do not require Git.

```bash
bun "${PARAX_ROOT}/bin/parax-config.ts" list "$@"
bun "${PARAX_ROOT}/bin/parax-config.ts" defaults "$@"
bun "${PARAX_ROOT}/bin/parax-config.ts" get "$@"
bun "${PARAX_ROOT}/bin/parax-config.ts" is-set "$@"
bun "${PARAX_ROOT}/bin/parax-config.ts" set "$@"
bun "${PARAX_ROOT}/bin/parax-config.ts" reset "$@"
```

Return the CLI output. `list` includes all six keys with their effective values and sources; `defaults` gives their defaults. All keys, including `routing_declined`, work directly. `is-set` returning `false` is a successful read. A successful set or reset may print nothing; report completion from exit 0. Reset removes the override. Report actual errors and exit codes without retrying a write.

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

For `configure`, bind the complete JSON text after the action as one shell-quoted data value, `PATCH`. Send it to stdin and close the pipe. For example, `branch configure {"base_branch":"trunk"}` sets the base; `branch configure {"base_branch":null}` clears the override. Do not pass the JSON as an argument or a filename.

```bash
tree=$(LC_ALL=C git rev-parse --is-inside-work-tree) || exit $?
if [ "$tree" = true ]; then
  printf '%s' "$PATCH" | bun "${PARAX_ROOT}/bin/parax-branch-policy.ts" configure
else
  printf '%s\n' 'Project settings require a Git working tree.' >&2
  exit 1
fi
```

Use the returned `path` and read-back `settings`; `changed: false` means no change. On failure, report the actual error and exit code, without claiming the write took effect or the old state was preserved.

## No arguments

Show the current settings before asking a question. Read the five public global settings from the installed module:

```bash
bun -e 'const { currentInteractiveConfigSpecs } = await import(process.argv.at(-1)); console.log(JSON.stringify(currentInteractiveConfigSpecs()))' "${PARAX_ROOT}/bin/parax-config.ts"
```

Run the project status block as well. **Tell the user** each returned global label or key, its current value and source (`set` or `default`). In a working tree also show the effective naming mode and pattern if present, base, and protection policy. These are effective values, not a list of stored overrides. Tool output alone does not show the settings to the user. If one read fails, report its error and continue with the other scope. If the user only wants to inspect or writes are prohibited, stop after the display without opening a menu.

Then ask which setting and action the user wants. Group choices by scope or setting to fit the host. On Claude use the available AskUserQuestion tool (including its host-exposed MCP form); on Codex use `request_user_input`. If the tool is absent or its call failed before showing the question, present the same choices in text and wait for the user's reply. If it showed the question or delivery is uncertain, leave it pending. Text replies can supply a value or a complete list. Cancellation, no answer, view-only, or an incomplete choice makes no change.

After an explicit, complete choice, run the corresponding command **once**:

- Global: use the selected key and one of its returned `values`, or reset that key to its default. Do not offer hidden keys in the menu.
- Project: send only the chosen top-level field. `base_branch` takes a branch name; `branch_naming` takes `{mode,pattern?}` with `ask` or `smart`; `protected_branches` takes the complete additional list. A naming object or list replaces the whole item. Carry forward the current pattern when changing only the mode and the user wants to keep it. Use top-level `null` to remove an override. Omitted fields stay in place. Never write back the status object or use its built-in protection patterns as the user's list.
