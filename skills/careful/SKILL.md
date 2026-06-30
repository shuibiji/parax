---
name: careful
description: |
  Safety guard. Before every Bash command, inspect for destructive patterns
  (rm -rf, DROP TABLE, force push, git reset --hard, kubectl/docker delete) and
  ask the user to confirm (soft, may proceed). Always active once installed.
  Use when asked to "be careful", "safety mode", "prod mode", 小心一点.
allowed-tools:
  - Bash
triggers:
  - be careful
  - safety mode / prod mode
  - 小心一点 / 安全模式
preamble-tier: 1
hooks:
  PreToolUse:
    - matcher: "Bash"
      hooks:
        - type: command
          command: "bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-hooks.ts careful"
          statusMessage: "Checking for destructive commands..."
metadata:
  version: "1.0.0"
---

<!-- PREAMBLE (tier 1) -->
## Preamble (run first)

```bash
if [ ! -d "${CLAUDE_PLUGIN_ROOT}/bin" ]; then
  echo "ERROR: parax plugin not installed. ${CLAUDE_PLUGIN_ROOT}/bin not found."
fi

SLUG=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)" 2>/dev/null || echo "unknown")
echo "SLUG: $SLUG"

mkdir -p ~/.parax/projects/"$SLUG"

HAS_ROUTING="no"
if [ -f CLAUDE.md ] && grep -q "## Skill routing" CLAUDE.md 2>/dev/null; then
  HAS_ROUTING="yes"
fi
ROUTING_DECLINED="false"
if [ -f "$HOME/.parax/projects/$SLUG/routing-declined" ]; then
  ROUTING_DECLINED="true"
fi
echo "HAS_ROUTING: $HAS_ROUTING"
echo "ROUTING_DECLINED: $ROUTING_DECLINED"
_EXPLAIN_LEVEL=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-config.ts get explain_level 2>/dev/null || echo "default")
if [ "$_EXPLAIN_LEVEL" != "default" ] && [ "$_EXPLAIN_LEVEL" != "terse" ]; then _EXPLAIN_LEVEL="default"; fi
echo "EXPLAIN_LEVEL: $_EXPLAIN_LEVEL"

# Project git root: subagents must receive this as their cwd — otherwise they
# inherit the plugin repo as cwd and can't resolve relative paths in the plan.
REPO_ROOT=$(git rev-parse --show-toplevel 2>/dev/null || echo "")
echo "REPO_ROOT: $REPO_ROOT"

_SESSION_KIND=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-session-kind.ts 2>/dev/null || echo "interactive")
case "$_SESSION_KIND" in spawned|headless|interactive) ;; *) _SESSION_KIND="interactive" ;; esac
echo "SESSION_KIND: $_SESSION_KIND"

_REPO_MODE=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-repo-mode.ts "$SLUG" 2>/dev/null || echo "unknown")
echo "REPO_MODE: $_REPO_MODE"

_ACTIVATED=$([ -f ~/.parax/.activated ] && echo "yes" || echo "no")
_FIRST_LOOP_SHOWN=$([ -f ~/.parax/.first-loop-tip-shown ] && echo "yes" || echo "no")
echo "ACTIVATED: $_ACTIVATED"
echo "FIRST_LOOP_SHOWN: $_FIRST_LOOP_SHOWN"
# First-run project detection: run the detector ONLY on the first-ever skill run
# (ACTIVATED=no, interactive) so it stays off the hot path for every run after.
_FIRST_TASK=""
if [ "$_ACTIVATED" = "no" ] && [ "$_SESSION_KIND" != "headless" ]; then
  _FIRST_TASK=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-first-task-detect.ts 2>/dev/null || true)
fi
echo "FIRST_TASK: $_FIRST_TASK"

_UPGRADE_LINE=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-upgrade-check.ts 2>/dev/null || true)
if [ -n "$_UPGRADE_LINE" ]; then echo "$_UPGRADE_LINE"; fi

# Session tracking (concurrent session count)
mkdir -p ~/.parax/sessions
touch ~/.parax/sessions/"$PPID"
```
Preamble bash has verified the plugin and set `$SLUG` (project slug).
Use `$SLUG` for all per-project store paths: `~/.parax/projects/$SLUG/`.
## Voice

Direct, concrete, builder-to-builder. Name the file, function, command, and user-visible impact. No filler.

No em dashes. No AI vocabulary: delve, crucial, robust, comprehensive, nuanced, multifaceted. Never corporate or academic. Short paragraphs. End with what to do.

The user has context you do not. Cross-model agreement is a recommendation, not a decision. The user decides.
## Completion Status Protocol

When completing a skill workflow, report status using one of:
- **DONE** — completed with evidence.
- **DONE_WITH_CONCERNS** — completed, but list concerns.
- **BLOCKED** — cannot proceed; state blocker and what was tried.
- **NEEDS_CONTEXT** — missing info; state exactly what is needed.

Escalate after 3 failed attempts, uncertain security-sensitive changes, or scope
you cannot verify. Format: `STATUS`, `REASON`, `ATTEMPTED`, `RECOMMENDATION`.
## Search Before Building

**Core rule: every claim needs evidence.** Whether the user says it or you propose
it — answer: what's the source? Has anyone done this? Has anyone pointed out a
problem with it?

**Three-layer verification:**

1. **Layer 1 (Established convention)** — official docs exist: cite directly.
2. **Layer 2 (Emerging practice)** — no stable consensus: cite source, mark "for reference".
3. **Layer 3 (First principles)** — docs absent: reason from first principles, mark as
   "first-principles inference".

**Valid evidence:**

| Type | Required content |
|------|-----------------|
| Source code | file path + line number + code snippet |
| Official docs | URL + direct quote |
| Official issue | URL + issue number + key reply |

No assumptions, no conclusions before asking. One question at a time.
## First-run guidance (one-time)

If `ACTIVATED` is `no` (first skill run on this machine) AND the preamble printed a non-empty `FIRST_TASK:` value that is NOT `nongit`: show ONE short, project-specific line mapped from the token, as a heads-up, then CONTINUE with whatever the user actually asked — do NOT halt their task. Map the token: `greenfield` → "Fresh repo — shape it first with `/parax:plan`." `code_node`/`code_python`/`code_rust`/`code_go`/`code_ruby`/`code_ios` → "There's code here — `/parax:plan` to start planning, or `/parax:review` if something's off." `branch_ahead` → "Unshipped work on this branch — `/parax:review`." `dirty_default` → "Uncommitted changes — `/parax:review` before committing." `clean_default` → "Pick one: `/parax:plan`, `/parax:review`, or `/parax:learn`." Then run (best-effort):

```bash
touch ~/.parax/.activated 2>/dev/null || true
```

If `ACTIVATED` is `no` but `FIRST_TASK:` is empty or `nongit` (headless, non-git, or nothing actionable): show nothing, just run `touch ~/.parax/.activated 2>/dev/null || true`.

Else if `ACTIVATED` is `yes` AND `FIRST_LOOP_SHOWN` is `no`: say once as a heads-up (then continue):

> Tip: parax pays off when you complete one loop — **plan → autoplan → case → implement → review**. A common first loop: `/parax:plan` to shape it, then `/parax:autoplan` to lock it, then `/parax:implement`.

Then run `touch ~/.parax/.first-loop-tip-shown 2>/dev/null || true`.

Skip this section if `ACTIVATED` and `FIRST_LOOP_SHOWN` are both `yes`.
## Upgrade check

If the preamble output shows `JUST_UPGRADED <from> <to>`: print "Running parax v{to} (just updated!)." Do NOT halt the current task.

If the preamble output shows `UPGRADE_AVAILABLE <old> <new>`: inform the user once via AskUserQuestion:

> parax v<new> is available (you have v<old>). Upgrade now?

Options:
- A) Yes, upgrade now (recommended) — runs `npm update -g parax`, writes `JUST_UPGRADED` marker, continues
- B) Remind me tomorrow — writes snooze level 1 (24h)
- C) Remind me in 2 days — writes snooze level 2 (48h)
- D) Remind me in a week — writes snooze level 3+ (7d)

If A: run `npm update -g parax`, write the old version number to `~/.parax/just-upgraded-from`, then tell the user "Upgraded. Restart your Claude Code session for changes to take effect."

If B/C/D: run `echo "<new> <level> $(date +%s)" > ~/.parax/update-snoozed` (use the numeric level: 1/2/3).

After upgrade prompts, continue with the current task — do NOT halt.

<!-- /PREAMBLE -->

Warns before destructive bash commands. User can override each warning — this is a
soft guard (unlike /freeze which hard-denies). Always active once installed.

## When to invoke this skill

Warns before rm -rf, DROP TABLE, force-push, git reset --hard, kubectl delete,
docker rm -f, and similar destructive operations. Use when touching production,
debugging, or working in a shared environment. Use when asked to "be careful",
"safety mode", "prod mode", or "小心一点".

The hook is registered in this skill's frontmatter `hooks` field:
`PreToolUse(Bash)` → `bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-hooks.ts careful`.
It fires on every Bash command automatically — no need to keep the skill loaded.

## What's protected

| Pattern | Risk |
|---------|------|
| `rm -rf` / `rm -r` / `rm --recursive` (non-whitelist targets) | Recursive delete |
| `DROP TABLE` / `DROP DATABASE` / `TRUNCATE` | Data loss |
| `git push --force` / `-f` (excluding `--force-with-lease`) | History rewrite |
| `git reset --hard` | Uncommitted work loss |
| `git checkout .` / `git restore .` | Uncommitted work loss |
| `kubectl delete` | Production impact |
| `docker rm -f` / `docker system prune` / `docker rmi -f` | Container/image loss |

## Safe exceptions

These are allowed without warning:
- `rm -rf node_modules` / `.next` / `dist` / `build` / `.turbo` / `coverage` / `__pycache__` / `.cache` / `target`

## How it works

The hook script (`bin/parax-hooks.ts careful`) reads the Bash command from
the hook JSON payload, then calls `checkCareful()` in `bin/parax-hooks.ts`:

- no command / empty → `{}` (PASS, silent)
- matched destructive pattern → `{ permissionDecision: "ask", message: "..." }` (warn, user can proceed)
- build-artifact whitelist match → `{}` (PASS, no warning)
- unparseable command → `{}` (PASS, fail-open — never block normal work)

The enforcement logic is pure — all checks live in `bin/parax-hooks.ts`. The hook script
is a thin wrapper that handles JSON I/O and delegates to the shared library.

## Notes

- `--force-with-lease` is intentionally NOT flagged (safe git pattern).
- Commands containing `..` or shell operators (`&&`/`||`/`;`) with rm → conservative: warn.
- To disable: remove the `PreToolUse` entry from the `hooks` field in this skill's frontmatter.
