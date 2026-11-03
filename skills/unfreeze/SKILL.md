---
name: unfreeze
description: Use to remove the file-edit boundary created by freeze.
allowed-tools:
  - Bash
  - Read
when_to_use: |
  Use when the user wants to remove the file-edit boundary created by freeze, such as
  “remove the directory freeze” or “allow edits everywhere again”. It is safe when no freeze is active.
metadata:
  version: "1.0.0"
---
<!-- AUTO-GENERATED from unfreeze/SKILL.md.tmpl — do not edit directly -->
<!-- Regenerate: PARAX_HOST=claude bun run build -->

## When to invoke this skill

Changes take effect immediately, and no active freeze is a safe no-op. Claude Code only.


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

Remove the edit restriction set by `/parax:freeze`. Normal Write/Edit checks then add
no Freeze directory restriction. No active project boundary is a safe no-op.

## When to invoke this skill

Use when you want to widen edit scope without ending the session.
Use when asked to "unfreeze", "unlock edits", "remove freeze", or "allow all edits".

## Clear the boundary

The current project's freeze state lives at
`${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG/freeze-dir.txt`. Do not read or remove it with shell text
tools. Keep the current request's working directory and the host's startup environment.
The command uses the explicit project identifier when provided; otherwise it derives it
in that directory, after validating the state root.
The state root must be absolute and match the location used by Freeze and its Hooks.
If the project, installation or shared state location cannot be established, stop.
Run from that same working directory:

```bash
export SLUG
bun "${PARAX_ROOT}/bin/parax-freeze.ts" clear
```

The command must exit zero before its JSON is used. `removed:"valid"` reports the previous boundary,
`removed:"corrupt"` confirms that an existing malformed or symlink state was explicitly removed, and
`removed:"absent"` is the idempotent no-op. Tell the user the exact result; never present corrupt state as
if it had been absent. The current conversation keeps any Edit and Write Hooks already mounted by the Freeze
Skill. Removing this project's boundary adds no directory restriction on later checks;
it does not create a Hook scope in a conversation that never enabled Freeze.
Run `/parax:freeze` to set a boundary again. Careful and other permissions remain in effect.
