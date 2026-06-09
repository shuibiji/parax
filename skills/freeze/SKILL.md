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
          command: "bun ${CLAUDE_PLUGIN_ROOT}/skills/freeze/scripts/check-freeze.ts"
metadata:
  sf-type: auxiliary
  sf-module: freeze
  version: "1.0.0"
---

<!-- PREAMBLE (tier 1) -->
<!-- preamble:env -->
Resolve the project slug ONCE at entry: `slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")` and reuse it for every per-project store path (profile/timeline/learnings under projects/{slug}/).
Voice: lead with the point, concrete, no AI-vocab. Completion status: DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT.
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
`PreToolUse(Write|Edit)` → `bun ${CLAUDE_PLUGIN_ROOT}/skills/freeze/scripts/check-freeze.ts` →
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
