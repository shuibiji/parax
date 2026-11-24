---
name: freeze
description: Restricts later Write and Edit operations to one directory until unfreeze removes the boundary.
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
          command: '"${PARAX_ROOT}"/hosts/claude/hooks/freeze-hook'
    - matcher: Write
      hooks:
        - type: command
          command: '"${PARAX_ROOT}"/hosts/claude/hooks/freeze-hook'
metadata:
  version: "1.0.0"
---
<!-- AUTO-GENERATED from freeze/SKILL.md.tmpl — do not edit directly -->
<!-- Regenerate: Run PARAX_HOST=claude bun run build with the original build options, omitting --dry-run. -->

## When to invoke this skill

Use to prevent out-of-scope file changes. Claude Code only.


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

Freeze restricts Edit and Write to one user-selected directory for the current
conversation. An outside edit is denied, not offered a one-time approval. This is
an edit guard, not an operating-system security boundary. Bash and other writing
tools are not covered; never switch tools to bypass the user's chosen boundary.

## Setup

The host mounts this Skill's frontmatter Edit and Write Hooks for the current
conversation. Both run `${PARAX_ROOT}/hosts/claude/hooks/freeze-hook`. This is the
only Claude Freeze mount: other conversations do not inherit it from a state file.
Confirm that this Skill loaded and its native Hooks are available before proceeding.
If mounting is unavailable, disabled, untrusted or reported as failed, STOP and
explain that protection is unconfirmed. Do not infer activation from a boundary file.

Use the current request's working directory throughout setup. Use an explicit legal
`SLUG` when provided; otherwise run `bun "${PARAX_ROOT}/bin/parax-slug.ts"` in that
working directory. The project identifier must be nonempty, contain only letters,
numbers, dots, underscores or hyphens, and not consist entirely of dots. Use the
host's startup `PARAX_STATE_ROOT` only if it is absolute; when unset use `$HOME/.parax`.
Keep that absolute value as `STATE_ROOT`. If the project or the shared state location
cannot be established, STOP rather than writing somewhere else.

### Choose the directory

Use a directory the user already explicitly provided. Otherwise use AskUserQuestion
to obtain their exact path in the host's supported input format. Do not choose the
repository's top-level directory for them. If they cancel, do not answer, or the
question tool cannot obtain an answer, STOP without changing the project boundary.
The current session scope and any prior boundary retain their existing meaning.

Pass the path as one correctly quoted argument, preserving legal spaces and quotes.
Do not execute it as shell code, an environment expression or a wildcard. Relative
paths are relative to the request's working directory, not the installation directory.
An explicitly selected directory may be outside the current repository.

### Set and confirm

Run the installed state command in that same request context, replacing the directory
placeholder with one safely quoted argument:

```text
PARAX_STATE_ROOT="$STATE_ROOT" SLUG="$SLUG" bun "${PARAX_ROOT}/bin/parax-freeze.ts" set <directory-argument>
```

The TypeScript writer rejects empty or whitespace-only input, missing directories,
non-directories, the filesystem root and paths the fixed format cannot represent.
It resolves the physical directory, owns the fixed state path, serializes changes,
atomically replaces absent, unreadable, invalid or different state, and reads it back.
An identical valid value returns `changed=false`; the current session is still enabled.

Accept success only with exit code zero and valid JSON: boolean `changed`, the exact
`path` for this project and state root, and the selected physical `boundary` ending
in `/`. Tell the user the actual directory, protected tools and current-session scope.
Explain that another Freeze replaces this project's shared boundary, Unfreeze removes
it, and ending this session ends only this session's checks.

On command failure, invalid JSON, inconsistent fields or failed confirmation, report
that setup was not confirmed. The write may already have happened. In the same known
context, inspect the actual state with:

```text
PARAX_STATE_ROOT="$STATE_ROOT" SLUG="$SLUG" bun "${PARAX_ROOT}/bin/parax-freeze.ts" read
```

Accept a read only with exit code zero, the matching `path`, boolean `active`, and
`boundary` set to the valid directory when active or null when absent. Report the
actual boundary or absence; if reading fails, report that the state is unknown.
Do not turn the failed setup into success, promise rollback, clear it automatically,
or switch context or tools to bypass a refusal. `read.active` describes project state,
not whether this conversation's native checks are active.

## State and Edit Checks

The unique project file is
`${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG/freeze-dir.txt`. It is a regular
UTF-8 file with one physical absolute directory, one trailing `/` and exactly one
final LF, at most 4097 bytes. The project directory is private (`0700`) and the file
is private (`0600`). State writes and removal belong to `bin/parax-freeze.ts`.

Claude checks the original Edit or Write `tool_input.file_path` before execution,
using the request's `cwd`. A valid nonediting event adds no Freeze restriction.
Malformed input or an event that cannot be identified returns a correctly encoded
nested `hookSpecificOutput` with `hookEventName: "PreToolUse"`,
`permissionDecision: "deny"` and the specific `permissionDecisionReason`.

For an enabled session, genuine project-state absence adds no directory restriction.
Unreadable, malformed, linked or non-regular state is an error, not absence. Confirm
that the saved physical boundary still exists at that location. With a valid boundary,
a missing or non-string editing target is refused.

Resolve existing path components and symlinks before handling `..`. For a new file,
resolve existing parents and retain the not-yet-created suffix. Content writes follow
the final symlink. Cycles, broken links, permission errors and nondirectory parents
are failures, not reasons to use a lexical approximation. The actual target must be
the boundary itself or inside its directory tree: `/src-old` is outside `/src`, while
an ordinary directory named `..cache` inside the boundary is allowed.

The state file follows the same containment rule as any other editing target. On
refusal, explain the real reason and boundary; the user can choose another Freeze
directory or explicitly invoke `/parax:unfreeze`. Careful approval does not override
an out-of-boundary edit.

## Session Lifetime

The host keeps this Skill's Edit and Write Hooks active after the Skill body returns,
a normal reply ends or this conversation is compacted. Unfreeze calls the current
project's `clear` operation; the mounted Hooks remain and add no directory restriction
when the project boundary is absent. A true session end removes only this native
mount's scope, not the project file. A new conversation must invoke Freeze again.

Within the same conversation, changing projects keeps the session enabled but reads
the current request's project boundary, not the project containing the editing target.
Enabled conversations in the same project read the latest shared value on every edit.
Setting, replacing or clearing Freeze does not change Careful activation or approvals.

If the host reports that a Hook did not run, timed out, crashed or returned invalid
output, report protection as unconfirmed and use the actual tool result. Do not claim
an edit was blocked or undone without evidence. Freeze can run independently, with
no Plan, reviews or other upstream artifacts.
