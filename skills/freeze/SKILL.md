---
name: freeze
description: Restricts Write and Edit on Claude and write_file and edit_file on AGY to one directory.
allowed-tools:
  - Bash
  - Read
  - AskUserQuestion
when_to_use: |
  Use when the user wants a hard file-edit boundary restricted to one directory,
  such as “only allow edits in this directory”. Use careful for warnings about destructive commands.
hooks:
  PreToolUse:
    - matcher: Edit
      hooks:
        - type: command
          command: '"${PARAX_ROOT}"/hooks/claude/freeze-hook'
    - matcher: Write
      hooks:
        - type: command
          command: '"${PARAX_ROOT}"/hooks/claude/freeze-hook'
metadata:
  version: "1.0.0"
---
<!-- AUTO-GENERATED from freeze/SKILL.md.tmpl — do not edit directly -->
<!-- Regenerate: Run PARAX_HOST=claude bun run build with the original build options, omitting --dry-run. -->

## When to invoke this skill

Use to prevent out-of-scope file changes.


Freeze restricts `write_file` and `edit_file` on AGY to the selected boundary in this conversation.
On Claude it restricts Edit and Write. Shell commands and other write tools are outside its scope. Never switch tools to bypass a refusal.

## Setup

On AGY, use the installed `PreToolUse(run_command)` Hook before choosing a directory.
Substitute the literal absolute runtime path in `bun "${PARAX_ROOT}/bin/parax-freeze.ts" activate`
and run it alone. Only the Hook may append `--confirmed-session <conversationId>` via
`overwrite.CommandLine`. Require exit zero and this call's disk-verified `mode=freeze`,
`active=true`, current `conversationId`, `slug` and absolute `state_root`. Stop before
asking or setting if the Hook is missing, the receipt is absent or the context differs.
`requested=true` alone is insufficient. Use the confirmed project and state root for
set and read. Skip the other hosts' mount and slug instructions.

AGY checks `write_file` and `edit_file` using `toolCall.args.Path` or `TargetFile`.
`allow` preserves host permissions. Outside or unverifiable edits and wrapper failures
return `deny`. Shell writes are outside this boundary. Supervised sessions skip
`SessionStart` cleanup. Otherwise it removes other sessions inactive for over seven
days and preserves shared project boundaries.

For the other hosts, follow their activation instructions:

Confirm that the host mounted this Skill's Edit and Write Hooks before asking for a
directory. If the mount is missing, untrusted or failed, stop and report it. A saved
project boundary alone does not activate a conversation.

If `PARAX_STATE_ROOT` is unset or empty, use `$HOME/.parax` as `STATE_ROOT`.
Otherwise, require an absolute path and use it as `STATE_ROOT`.

### Choose the directory

Use the directory the user supplied. If you need to ask, follow the rule for the question:

- **Directory choices on AGY:** Use `ask_question` to collect the user's choice.
- **Directory choices on other hosts:** If no directory was supplied, use AskUserQuestion to obtain the user's exact path.
- **Open-ended path on any host:** In an interactive session, ask in plain text and wait for the exact path. In a spawned session, report the missing path and stop without asking in chat or changing the boundary.

If the question tool is unavailable or fails when offering choices, stop without changing
the boundary. Do the same if the user cancels or gives no answer to either kind of question.
Never choose a default directory. Use the request's
working directory and pass the selected path as one safely quoted literal argument.
A directory outside the repository is allowed; the filesystem root is rejected.

If project detection falls back to `unknown`, stop before setting the boundary. In an interactive session ask for an explicit project
slug; in a spawned session report the missing slug without asking. Never pass that fallback as `SLUG`. An explicit
`SLUG` or `PARAX_PROJECT_SLUG` of `unknown` remains valid.

For this set, use the legal explicit `SLUG` if supplied. Otherwise, after the user
selects a directory, run `PARAX_STATE_ROOT="$STATE_ROOT" bun "${PARAX_ROOT}/bin/parax-slug.ts"`
in the request directory. Use its output as `SLUG` for set and any failure inspection.

```text
PARAX_STATE_ROOT="$STATE_ROOT" SLUG="$SLUG" bun "${PARAX_ROOT}/bin/parax-freeze.ts" set <directory-argument>
```

Require exit zero and valid JSON: `path` matches `$STATE_ROOT/projects/$SLUG/freeze-dir.txt`,
`changed` is boolean, and `boundary` names the selected physical directory ending in `/`.
Even for an unchanged boundary, tell the user the directory, protected tools and
current-session scope: another Freeze replaces the project's boundary; Unfreeze clears
it; ending this session ends its checks but leaves the shared boundary in place.
On failure or invalid output, report the error and inspect the same known project
without retrying or rolling back:

```text
PARAX_STATE_ROOT="$STATE_ROOT" SLUG="$SLUG" bun "${PARAX_ROOT}/bin/parax-freeze.ts" read
```

Require exit zero and valid JSON with the same `path`. Report the canonical directory
ending in `/` for `active=true`, or absence for `active=false` with a null `boundary`.
If inspection fails or the fields conflict, report the state as unknown. Keep the
original setup failure even when inspection succeeds.

## Edit checks and lifetime

The mounted Hooks last through replies and compaction until the conversation ends.
After the Skill returns, replies, compaction and switching projects keep this session's
checks active. New conversations must invoke Freeze again. Each enabled session
reads the current request's project boundary on each edit. Absence adds no
restriction; errors and outside targets are refused. Explain the actual reason. For
an outside target, show the boundary. In a spawned session report the refusal and stop.
In an interactive session ask the user to choose a new Freeze directory or explicitly invoke `/parax:unfreeze`. Careful approval does not override it.
If the host reports a Hook failure, report protection as unconfirmed. Do not claim an
edit was blocked or undone. `/parax:unfreeze` clears the project boundary without
changing Careful or the session's activation.
