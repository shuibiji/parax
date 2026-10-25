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
metadata:
  version: "1.0.0"
---
<!-- AUTO-GENERATED from freeze/SKILL.md.tmpl — do not edit directly -->
<!-- Regenerate: PARAX_HOST=claude bun run build -->

## When to invoke this skill

Use to prevent out-of-scope file changes. Claude Code only.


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

Lock file edits to a specific directory. Any Write or Edit operation targeting a
file outside the allowed path will be **blocked** (hard denial — user cannot override,
unlike /careful which asks).

Note: Bash writes (echo >, cp, sed -i) bypass this guard — it only covers the
Write/Edit tools. Stated honestly, not hidden.

## When to invoke this skill

Blocks Write and Edit outside the allowed path. Use when debugging to prevent
accidentally changing unrelated code, or when you want to scope changes to one module.
Use when asked to "freeze dir", "restrict edits to a directory", "lock dir",
"冻结目录", or "只允许改".

## Setup

Ask the user which directory to restrict edits to. Use AskUserQuestion:

- Question: "Which directory should I restrict edits to? Write/Edit outside this path will be blocked."
- Text input (not multiple choice) — the user types a path.

Once the user provides a directory path, pass that value to the TypeScript state command:

```bash
SLUG="$SLUG" bun ${PARAX_ROOT}/bin/parax-freeze.ts set "<user-provided-path>"
```

The command must exit zero before its JSON is used. It resolves the physical directory, rejects missing,
non-directory, and filesystem-root targets, and owns the fixed path, canonical bytes, lock, and atomic
replacement. A non-zero exit leaves the previous boundary unchanged; STOP and report the concrete error.
Use the returned `boundary` only after success.

Tell the user: "Write/Edit is now restricted to `<path>/`. To lift it, run `/unfreeze`."

## How it works

The plugin-level hook registered in `hooks/hooks.json` fires on every Write/Edit,
including later turns after this skill finishes:
`PreToolUse(Write|Edit)` → `${PARAX_ROOT}/hosts/claude/hooks/freeze-hook` →
`hosts/claude/hooks/freeze-hook.ts checkFreeze()`.

The hook derives the current project slug and strictly reads the freeze boundary from
`${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG/freeze-dir.txt`. It accepts only a regular UTF-8 file
containing one physical absolute directory with one trailing slash and exactly one final newline. It then
checks the target `file_path` by path-relative containment. If the state exists but cannot be parsed → DENY.
The boundary persists until `/unfreeze` deletes this project's state file.

Enforcement rules (checkFreeze, hosts/claude/hooks/freeze-hook.ts):
- no state file → PASS (no freeze active)
- corrupt / "/" / relative boundary → DENY (fail-closed)
- state file follows the same containment rule (normally outside the boundary → DENY)
- target inside boundary → PASS
- target outside boundary → DENY (user cannot override)

## Notes

- Freeze applies to Write and Edit tools only — Read, Bash, Glob, Grep are unaffected
- Containment is path-relative (resolve + relative), so `/src` never matches `/src-old`
- Bash writes (echo >, cp, sed -i) are NOT caught — this is an edit guard, not a security boundary
- /freeze and /unfreeze call the TypeScript state command instead of writing the marker through shell text tools
- To deactivate, run `/unfreeze`
