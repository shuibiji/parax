---
name: unfreeze
description: |
  Remove the current project's Freeze edit boundary without ending the conversation.
allowed-tools:
  - Bash
  - Read
when_to_use: |
  Use when the user asks to remove the current project's Freeze directory restriction,
  whether or not this conversation enabled Freeze.
metadata:
  version: "1.0.0"
---
<!-- AUTO-GENERATED from unfreeze/SKILL.md.tmpl — do not edit directly -->
<!-- Regenerate: Run PARAX_HOST=claude bun run build with the original build options, omitting --dry-run. -->

Remove the edit restriction set by `/parax:freeze` from the current project.
On AGY, `write_file` and `edit_file` have no Freeze directory restriction while the boundary is absent.
On Claude: Normal Write/Edit checks add no directory restriction while the boundary is absent.

## Clear the boundary

An explicit removal request authorizes only this project's clear. No prior Freeze,
Plan or active Hook is required. Keep the request directory, startup environment
and Bash permissions. Use the explicit project identifier if supplied; otherwise
let the command derive it. If `PARAX_STATE_ROOT` is unset or empty, use `$HOME/.parax`.
A nonempty value must be absolute. Stop if the project or location is unknown.

```bash
export SLUG
bun "${PARAX_ROOT}/bin/parax-freeze.ts" clear
```

Require exit zero and a valid JSON object with `path` matching `<state-root>/projects/<project-slug>/freeze-dir.txt`.
Use the explicit `$SLUG` when supplied. Otherwise use the current request's project
as resolved by the installed `lib/config/settings.ts` rules, not an empty shell value or
the target of an edit. If project identity is unclear, report the result as unconfirmed.
After a successful clear, report the verified path and the matching result:

| removed | changed | boundary | Report |
|---|---|---|---|
| valid | true | Previous canonical directory ending in `/` | Removed that boundary |
| corrupt | true | null | Removed unreadable or invalid state; previous directory unknown |
| absent | false | null | This project already had no boundary |

On refusal, command failure or an invalid result, report the failure. If the same
context is known and execution is permitted, inspect the current project:

```bash
export SLUG
bun "${PARAX_ROOT}/bin/parax-freeze.ts" read
```

Require exit zero and a valid JSON object with the expected `path`. Report the current canonical directory
for `active=true`, or absence for `active=false` with null `boundary`. Otherwise
report the state as unknown. Keep the original failure; do not retry, roll back
or delete files by hand. The former frozen directory and its contents are untouched.

## Session scope

On AGY, use `run_command` for the same clear and read operations, without `activate`
or `--confirmed-session`. A denied or failed clear leaves removal unconfirmed.
Keep the native Hook and any current Freeze activation. Subsequent `write_file` and
`edit_file` checks use the shared project boundary, adding no directory restriction
while it is absent. Check failures still deny edits. Supervised sessions skip `SessionStart` cleanup. Otherwise it affects
only other sessions inactive for over seven days, never the project boundary.

The current conversation keeps any Edit and Write Hooks mounted by Freeze.
Clear never activates a session. Other enabled sessions in this project see the
current boundary state or a later replacement. Other projects and Careful are unchanged.
To freeze again, run `/parax:freeze`.
