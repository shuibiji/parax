---
name: freeze
description: |
  Directory write-freeze. Sets a directory boundary; every later Write/Edit
  outside it is hard-denied until /unfreeze. Fail-closed. Always active once set.
  Use when asked to "freeze dir", "lock dir", "restrict writes", 冻结目录.
allowed-tools:
  - Bash
  - Read
  - Write
triggers:
  - freeze dir / lock dir
  - restrict writes
  - 冻结目录 / 只允许改
preamble-tier: 1
hooks:
  PreToolUse:
    - matcher: "Write|Edit"
      hooks:
        - type: command
          command: "bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-freeze-check.ts"
metadata:
  sf-type: auxiliary
  sf-module: freeze
  version: "1.0.0"
---

<!-- PREAMBLE (tier 1) -->
<!-- preamble:env -->
Resolve the project slug ONCE at entry:
`slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")`
and reuse it for every per-project store path: learnings + requirement folders
under `~/.strictest-father/projects/{slug}/`. The slug is the stable key across sessions.
## Voice

Direct product and engineering judgment, compressed for runtime.

- Lead with the point. Say what it does, why it matters, and what changes.
- Be concrete. Name files, functions, line numbers, commands, outputs, and real numbers.
- Tie technical choices to user outcomes.
- Be direct about quality. Bugs matter. Edge cases matter. Fix the whole thing.
- Sound like a builder talking to a builder, not a consultant presenting to a client.
- No em dashes. No AI vocabulary: delve, crucial, robust, comprehensive, nuanced,
  multifaceted, furthermore, moreover, additionally, pivotal, landscape, tapestry,
  underscore, foster, showcase, intricate, vibrant, fundamental, significant.
- The user has context you do not: domain knowledge, timing, relationships, taste.
  Cross-model agreement is a recommendation, not a decision. The user decides.

## Karpathy Guidelines

**1. Think Before Coding** — State assumptions explicitly. If unclear, stop. Name
what is confusing. Ask. Surface tradeoffs, don't pick silently.

**2. Simplicity First** — Minimum code. No features beyond what was asked. No
abstractions for single-use code. If 200 lines could be 50, rewrite it.

**3. Surgical Changes** — Touch only what you must. Don't "improve" adjacent code.
Match existing style. If you notice unrelated dead code, mention it — don't delete
it unless asked.

**4. Goal-Driven Execution** — Turn tasks into verifiable goals. Define success
criteria upfront. Loop until verified.
## Completion Status Protocol

When completing a skill workflow, report status using one of:
- **DONE** — completed with evidence.
- **DONE_WITH_CONCERNS** — completed, but list concerns.
- **BLOCKED** — cannot proceed; state blocker and what was tried.
- **NEEDS_CONTEXT** — missing info; state exactly what is needed.

Escalate after 3 failed attempts, uncertain security-sensitive changes, or scope
you cannot verify. Format: `STATUS`, `REASON`, `ATTEMPTED`, `RECOMMENDATION`.
<!-- /PREAMBLE -->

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

Ask the user which directory to restrict edits to:

- Question: "Which directory should I restrict edits to? Write/Edit outside this path will be blocked."
- Text input — the user types a path.

Once the user provides a directory path:

1. Resolve it to an absolute path:
```bash
FREEZE_DIR=$(cd "<user-provided-path>" 2>/dev/null && pwd)
echo "$FREEZE_DIR"
```

2. Ensure trailing slash (prevents `/src` from matching `/src-old`) and save:
```bash
FREEZE_DIR="${FREEZE_DIR%/}/"
mkdir -p ~/.strictest-father
echo "$FREEZE_DIR" > ~/.strictest-father/freeze-dir.txt
echo "Freeze boundary set: $FREEZE_DIR"
```

Tell the user: "Write/Edit is now restricted to `<path>/`. To lift it, run `/unfreeze`
or end the session."

## How it works

The hook (declared in this skill's frontmatter `hooks` field) fires on every Write/Edit:
`PreToolUse(Write|Edit)` → `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-freeze-check.ts` →
`lib/write-guard.ts checkFreeze()`.

The hook reads the freeze boundary from `~/.strictest-father/freeze-dir.txt`, then
checks whether the target file_path starts with that directory. If not → DENY. The
boundary persists until the file is deleted (/unfreeze) or the session ends.

Enforcement rules (checkFreeze, lib/write-guard.ts):
- no state file → PASS (no freeze active)
- corrupt / "/" / relative boundary → DENY (fail-closed)
- state file itself → PASS (must be writable to update/lift)
- target inside boundary → PASS
- target outside boundary → DENY (user cannot override)

## Notes

- Freeze applies to Write and Edit tools only — Read, Bash, Glob, Grep are unaffected
- The trailing `/` prevents `/src` from matching `/src-old`
- Bash writes (echo >, cp, sed -i) are NOT caught — this is an edit guard, not a security boundary
- To deactivate, run `/unfreeze` or end the conversation
