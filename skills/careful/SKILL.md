---
name: careful
description: Checks destructive Bash commands for the rest of the current conversation.
allowed-tools:
  - Bash
when_to_use: |
  Use when the user wants extra care before destructive commands in this conversation,
  such as production maintenance or work in a shared environment. Use freeze for an edit-directory boundary.
hooks:
  PreToolUse:
    - matcher: Bash
      hooks:
        - type: command
          command: '"${PARAX_ROOT}"/hosts/claude/hooks/careful-hook'
metadata:
  version: "1.0.0"
---
<!-- AUTO-GENERATED from careful/SKILL.md.tmpl — do not edit directly -->
<!-- Regenerate: Run PARAX_HOST=claude bun run build with the original build options, omitting --dry-run. -->

## When to invoke this skill

Ordinary risks require approval; clearly catastrophic simple commands are blocked. Use for extra command safety. Claude Code only.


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

Careful checks Bash commands before execution for the current conversation. Ordinary
risks are MEDIUM and require a decision; clearly catastrophic simple commands are
HIGH and are refused while protection is active. PASS adds no Careful restriction;
the host's own permissions still apply. <!-- parax-decision:careful:activation -->

## Activation

The host mounts this Skill's frontmatter `PreToolUse(Bash)` hook for the current
conversation, including Bash calls after this Skill returns. It runs
`${PARAX_ROOT}/hosts/claude/hooks/careful-hook`, whose TypeScript entry calls the shared
`lib/careful-policy.ts` rules. Other Skill calls do not activate Careful.

Confirm that the host loaded this Skill and mounted its Hook before saying protection
is active. If loading or mounting is unavailable or unconfirmed, explain that limit
and preserve the user's original task. After confirmed activation, briefly explain
the scope and return to that task. The host ends the Hook's scope with the conversation.

## Command checks

The Hook parses JSON and uses the complete `tool_input.command` string. It checks,
in order: session scope, command presence, obfuscated shell text, HIGH rules,
standalone generated-directory cleanup, the eight MEDIUM families, global extra
patterns, and current-project extra patterns. The first applicable result wins.
The command and pattern-file contents are inspected, never executed by the checker.

`${IFS}`, `$IFS`, base64 decoding inside command substitution, and decoded data piped
to `sh` or `bash` produce MEDIUM before the remaining checks.

### HIGH

Only directly recognizable simple commands enter HIGH. Semicolons, `&&`, `||`, pipes
or newlines keep a compound command out of HIGH, but its complete text is still
checked for MEDIUM risks.

- Recursive `rm` or `sudo rm`, with `-r`, `-R` or `--recursive`, when every target is
  `/`, `//`, `/*`, `~`, `~/`, `$HOME`, `$HOME/`, `${HOME}` or `${HOME}/`. Recognizable
  options and redirections are ignored and one surrounding quote layer is accepted.
  A home subdirectory, mixed targets or uncertain target set falls through to MEDIUM.
- An explicit `git push -f`, `--force` or plus refspec targeting the known default
  branch. Read local `origin/HEAD`, then `origin/main`, then `origin/master`; preserve
  complete names such as `release/2.0`. Ref targets such as `+main`, `+HEAD:main` and
  `HEAD:main`, including quoted forms, are compared literally. A force-only bare
  push is HIGH only on that known default branch. Unknown defaults remain MEDIUM.

`--force-with-lease` alone is MEDIUM, not HIGH. Additional explicit force flags or
plus refspecs still undergo HIGH classification. Do not rewrite the command, switch
hosts or disable protection to bypass a HIGH refusal.

### Safe cleanup

A complete standalone recursive `rm` may clean only these generated directories:
`node_modules`, `.next`, `dist`, `__pycache__`, `.cache`, `build`, `.turbo`, `coverage`.
Multiple targets, path prefixes, ordinary `$VAR` prefixes and uppercase `-R` are
supported. A safe suffix cannot exempt a chain, pipe, comment, newline, backtick or
`$()` command substitution. Anything outside this complete shape continues to the
ordinary checks.

### MEDIUM

Match the first family in this order against the full command; SQL is case-insensitive.

| Pattern | Risk |
|---------|------|
| Recursive `rm -r`, `rm -R`, short recursive flags or `rm --recursive` | Permanent file deletion |
| `DROP TABLE` or `DROP DATABASE` | Database object deletion |
| `TRUNCATE` | All table rows deleted |
| `git push` with force flags, including `--force-with-lease`, or a plus refspec | Remote history rewritten |
| `git reset --hard` | Uncommitted changes discarded |
| `git checkout .` or `git restore .` | Working-tree changes discarded |
| `kubectl delete` | Cluster resources deleted |
| `docker rm -f` or `docker system prune` | Containers, images or caches deleted |

### Extra patterns

Read `${STATE_ROOT}/careful-patterns.txt`, then
`${STATE_ROOT}/projects/${SLUG}/careful-patterns.txt`. `STATE_ROOT` is
`PARAX_STATE_ROOT` when set, otherwise `~/.parax`; identify the current project from
the command's working directory using the shared project rules. If its identity is
unknown, use only global rules, never another project's file.

Each line is a POSIX ERE, matched with `grep -E`. Skip missing files, blank lines,
`#` comments and invalid expressions. The first valid match adds a MEDIUM warning.
These files are used only after no earlier rule matched: they cannot override HIGH,
built-in warnings or an already accepted cleanup exception. Read or matching failure
is MEDIUM with the actual limitation. The user maintains these files; do not create
or modify them as part of activation.

## Host decisions

Claude receives `{}` for PASS. MEDIUM and HIGH return `hookSpecificOutput` with
`hookEventName: "PreToolUse"`, `permissionDecision: "ask"` or `"deny"`, and a correctly
JSON-encoded `permissionDecisionReason` containing the specific reason. A MEDIUM
approval concerns only this command; rejection or no answer leaves it unexecuted.
Protection stays active after any of these decisions.

For an identifiable non-Bash event, an inactive session, or a valid Bash event with
a missing, empty or non-string command, Careful adds no command restriction; other
Hooks still apply. Claude returns PASS for empty raw input. The shared Codex Hook
blocks empty, malformed or unidentifiable native events without issuing a token.
Claude treats nonempty malformed input as MEDIUM. A missing dependency or an
incomplete necessary command check also produces MEDIUM; explain the failure rather
than inventing a matched danger. Missing activation confirmation is never proof
that protection is active.

## Task boundaries

Careful works independently, with or without a Plan and with complete, partial or
absent upstream work. None of those conditions authorizes a dangerous command.
Repeated activation keeps the same conversation protected without granting blanket
approval. Careful activation and approval preserve Freeze's edit-directory boundary.
