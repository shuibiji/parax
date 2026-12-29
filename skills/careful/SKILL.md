---
name: careful
description: "Checks destructive commands in this conversation: run_command on AGY and Bash on other hosts."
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
          command: '"${PARAX_ROOT}"/hooks/claude/careful-hook'
metadata:
  version: "1.0.0"
---
<!-- AUTO-GENERATED from careful/SKILL.md.tmpl — do not edit directly -->
<!-- Regenerate: Run PARAX_HOST=claude bun run build with the original build options, omitting --dry-run. -->

## When to invoke this skill

Ordinary risks require approval; clearly catastrophic simple commands are blocked. Use for extra command safety.


Careful checks `run_command` on AGY and Bash on other hosts before execution
for the rest of this conversation. Ordinary risks are MEDIUM and require a decision; clearly catastrophic simple commands are
HIGH and are refused while protection is active. PASS adds no Careful restriction;
the host's own permissions still apply.

## Activation

On AGY, use the installed `PreToolUse(run_command)` Hook. Substitute the literal absolute runtime path and issue one standalone
`bun "${PARAX_ROOT}/bin/parax-agy-safety.ts" careful-enable` call. Only the Hook
may append `--confirmed-session <conversationId>` via `overwrite.CommandLine`.
Require exit zero and this call's disk-verified `mode=careful`, `active=true` and
current `conversationId`. A request alone, a previous receipt or a missing Hook
leaves activation unconfirmed. Explain the limit and preserve the original task.

AGY checks `toolCall.args.CommandLine` with the same policy. PASS returns `allow`
under normal host permissions. HIGH or an unreadable active event returns `deny`.
MEDIUM, failed policy checks and wrapper failures return `force_ask` for this
command only. Rejection or silence leaves it unexecuted. Supervised sessions skip
`SessionStart` cleanup. Otherwise it removes other sessions inactive for over seven
days, preserving project boundaries.

For the other hosts, follow their activation instructions:

The host mounts this Skill's frontmatter `PreToolUse(Bash)` hook for the current
conversation, including Bash calls after this Skill returns. It runs
`${PARAX_ROOT}/hooks/claude/careful-hook` (`.cmd` on Windows), whose TypeScript entry calls the shared
`lib/safety/careful.ts` rules. Other Skill calls do not activate Careful.

Confirm that the host loaded this Skill and mounted its Hook before saying protection
is active. If loading or mounting is unavailable or unconfirmed, explain that limit
and preserve the user's original task. After confirmed activation, briefly explain
the scope and return to that task. The host ends the Hook's scope with the conversation.

## Command checks

The Hook reads the full command from `CommandLine` on AGY or `tool_input.command` on Bash hosts. It checks,
in order: session scope, command presence, obfuscated shell text, HIGH rules,
standalone generated-directory cleanup, the eight MEDIUM families, global extra
patterns, and current-project extra patterns. The first applicable result wins.
The command and extra patterns are inspected, never executed by the checker.

`${IFS}`, `$IFS`, base64 decoding inside command substitution, and decoded data piped
to `sh` or `bash` produce MEDIUM before the remaining checks.

### HIGH

Only directly recognizable simple commands enter HIGH. Semicolons, `&&`, `||`, pipes
or newlines keep a compound command out of HIGH, but its complete text is still
checked for MEDIUM risks. Ignore unquoted `&>` and `&>>` redirections and their
destinations when identifying targets. Quoted text stays part of the target.

- Recursive `rm` or `sudo rm`, with `-r`, `-R` or `--recursive`, when every target is
  `/`, `//`, `/*`, `~`, `~/`, `$HOME`, `$HOME/`, `${HOME}` or `${HOME}/`. Recognizable
  options before `--` and redirections are ignored and one surrounding quote layer is accepted.
  A home subdirectory, mixed targets or uncertain target set falls through to MEDIUM.
- A `git push` with `-f`, `-fu`, `-uf`, `--force` or a plus refspec targeting the known
  default branch. Read local `origin/HEAD`, then `origin/main`, then `origin/master`;
  preserve complete names such as `release/2.0`. Ref targets such as `+main`, `+HEAD:main`
  and `HEAD:main`, including quoted forms, are compared literally. A bare push is HIGH only
  when its arguments consist solely of `-f` or `--force` and the current branch is that default.
  Unknown defaults remain MEDIUM.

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

Use the first matching family in this order. Recursive `rm` and force-push checks strip unquoted shell comments
and join backslash continuations. The other six families match the original command; SQL is case-insensitive.

| Pattern | Risk |
|---------|------|
| Recursive `rm -r`, `rm -R`, short recursive flags or `rm --recursive` | Permanent file deletion |
| `DROP TABLE` or `DROP DATABASE` | Database object deletion |
| `TRUNCATE` | All table rows deleted |
| `git push` with `-f`, `-fu`, `-uf`, `--force`, `--force-with-lease` or a plus refspec | Remote history rewritten |
| `git reset --hard` | Uncommitted changes discarded |
| `git checkout .`, `git checkout -- .` or `git restore .` | Working-tree changes discarded |
| `kubectl delete` | Cluster resources deleted |
| `docker rm -f` (also `-fv`, `-vf`, `-f=1`, `--force`, `--force=1` or `--force=true`) or `docker system prune` | Containers, images or caches deleted |

### Extra patterns

The Hook reads global rules first, then rules for the project identified from the
command's working directory. If the project is unknown, only global rules apply.
Use `parax config careful-patterns get --global` or `parax config careful-patterns get --project`
to view one scope. For an explicit edit, use `set` with the complete replacement on
stdin or `clear` to remove all rules in that scope. Do not edit rules during activation.

Each line is a POSIX ERE, matched with `grep -E`. Skip absent rules, blank lines,
`#` comments and invalid expressions. The first valid match adds a MEDIUM warning.
Extra rules run only after all earlier checks and cannot override HIGH, built-in
warnings or an accepted cleanup exception. Report a read or matching failure as
MEDIUM with the actual limitation.

## Host decisions

On hosts that use `PreToolUse(Bash)`, Careful skips non-Bash events, inactive
sessions and valid Bash events with a missing, empty or non-string command.
Other Hooks still apply. On AGY, follow the `run_command` rules above.

Claude adds no restriction for PASS, asks for MEDIUM and denies HIGH. Empty input
passes; malformed nonempty input prompts for approval. If a check fails, report
what failed. Approval applies only to the current command; rejection or silence
leaves it unexecuted. Protection stays active.

## Task boundaries

Careful works independently, with or without a Plan and with complete, partial or
absent upstream work. None of those conditions authorizes a dangerous command.
Repeated activation keeps the same conversation protected without granting blanket
approval. Careful activation and approval preserve Freeze's edit-directory boundary.
