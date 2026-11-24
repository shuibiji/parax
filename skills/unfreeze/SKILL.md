---
name: unfreeze
description: |
  Remove the current project's Freeze edit boundary without ending the conversation. Claude Code only.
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

Remove the edit restriction set by `/parax:freeze` from the current project.
Normal Write/Edit checks add no Freeze directory restriction after successful removal.
Only a genuinely absent project boundary is a safe no-op.

## When to invoke this skill

Use this skill only when the user asks to remove the current project's Freeze boundary.
The request authorizes clearing this project's Freeze boundary, not widening the user's
original task or executing edits. Run independently, without a Plan or upstream work.
Whether this conversation enabled Freeze is not a prerequisite for clearing project state.
Hook activation or trust is not a prerequisite either; obey the actual Bash permissions
without activating a session or changing its trust settings.

## Clear the boundary

The current project's freeze state lives at
`${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG/freeze-dir.txt`. Do not read or remove it with shell text
tools. Keep the current request's working directory and the host's startup environment.
The command uses the explicit project identifier when provided; otherwise it derives it
in that directory, after validating the state root. Use Freeze's project-identification
rules to establish the expected project path, not the location of an edited file.
The state root must be absolute and match the location used by Freeze and its Hooks.
If the project, installation or shared state location cannot be established, stop.
Run from that same working directory:

```bash
export SLUG
bun "${PARAX_ROOT}/bin/parax-freeze.ts" clear
```

If the host refuses execution or the command cannot start, report that removal was not
completed. Do not switch tools to remove state. The old frozen directory need not still
exist: clear removes only the fixed state entry, never that directory or its contents.

## Consume the result

Accept success only with exit code zero and a JSON object containing `changed`, `path`,
`removed` and `boundary`. Require a boolean `changed`, a string `path` matching this
project's expected state file, and one of these exact result combinations:

| removed | changed | boundary | Meaning |
|---|---|---|---|
| valid | true | Original boundary string | The strictly read prior boundary was removed and absence confirmed |
| corrupt | true | null | Existing state could not be strictly read; its entry was removed and absence confirmed |
| absent | false | null | The project boundary was already absent; no boundary was created |

For valid, the boundary must be the original canonical absolute directory with a trailing
slash. For corrupt, explain that the removed state could not be strictly read, which may
include a read error. Do not infer a particular corruption cause or claim a trusted old boundary.
For absent, report that this project had no boundary; do not describe corrupt state as absent.
Show the actual project state path and the trustworthy previous boundary when available.
The TypeScript command owns the transaction lock, strict read, nonrecursive removal and
absence confirmation. A failed operation is not evidence that state stayed unchanged.

Reject nonzero exits, invalid JSON, missing fields, wrong types, contradictory
combinations or a path for a different project or state root. Report the failure and
use the following inspection only while the same project, state root and installation
remain known and the host permits it. Otherwise report that current state is unknown.

## Inspect after failure

Keep the same working directory, project identifier and startup environment:

```bash
export SLUG
bun "${PARAX_ROOT}/bin/parax-freeze.ts" read
```

Require exit code zero, a valid JSON object, the same expected `path`, a boolean `active`
and the matching `boundary`: `active=false` with null means currently absent;
`active=true` with a canonical boundary string means a boundary currently exists.
Keep the clear failure even if read confirms absence. If a boundary exists, report that
actual value without guessing whether it survived removal or was set afterwards.
A read failure or invalid result leaves the current state unknown.
Do not retry clear, delete state through another tool, or roll back.

## Session and project scope

The current conversation keeps any Edit and Write Hooks already mounted by the Freeze
Skill. Removing this project's boundary adds no directory restriction on later checks;
it does not create a Hook scope in a conversation that never enabled Freeze.
Run `/parax:freeze` to set a boundary again. Careful and other permissions remain in effect.

Other enabled conversations in this project read the same cleared boundary; other projects
and private session records are unchanged. Hook, session-record or input errors still
follow Freeze's normal checks; clearing a project boundary does not repair those errors.
The result describes the state observed by this operation, not a permanent exemption:
another session may set a new boundary later. Report a newly observed boundary rather
than automatically removing it. Replies, compaction, project changes and true session
end retain Freeze's existing lifecycle; Unfreeze does not end the conversation.
