---
name: freeze
description: |
  Directory write-freeze. Sets a directory boundary; every later Write/Edit
  outside it is hard-denied until /unfreeze. Fail-closed. Always active once set.
  Use when asked to "freeze dir", "lock dir", "restrict writes", 冻结目录.
allowed-tools:
  - Bash
  - Read
  - AskUserQuestion
triggers:
  - freeze dir / lock dir
  - restrict writes
  - 冻结目录 / 只允许改
metadata:
  version: "1.0.0"
---
<!-- AUTO-GENERATED from freeze/SKILL.md.tmpl — do not edit directly -->
<!-- Regenerate: PARAX_HOST=claude bun run build -->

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

Once the user provides a directory path:

1. Resolve it to an absolute path — STOP if the path is invalid (an empty result here
   would otherwise be written as `/` and freeze the entire tree):
```bash
FREEZE_DIR=$(cd "<user-provided-path>" 2>/dev/null && pwd)
if [ -z "$FREEZE_DIR" ]; then
  echo "Path not found — freeze NOT set. Check the directory and re-run." >&2
  exit 1
fi
echo "$FREEZE_DIR"
```

2. Ensure trailing slash and save:
```bash
FREEZE_DIR="${FREEZE_DIR%/}/"
mkdir -p ~/.parax
echo "$FREEZE_DIR" > ~/.parax/freeze-dir.txt
echo "Freeze boundary set: $FREEZE_DIR"
```

Tell the user: "Write/Edit is now restricted to `<path>/`. To lift it, run `/unfreeze`."

## How it works

The plugin-level hook registered in `hooks/hooks.json` fires on every Write/Edit,
including later turns after this skill finishes:
`PreToolUse(Write|Edit)` → `${PARAX_ROOT}/hosts/claude/hooks/freeze-hook` →
`hosts/claude/hooks/freeze-hook.ts checkFreeze()`.

The hook reads the freeze boundary from `~/.parax/freeze-dir.txt`, then
checks whether the target file_path starts with that directory. If not → DENY. The
boundary persists until `/unfreeze` deletes the state file.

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
- /freeze and /unfreeze update the state file through Bash, which this Write/Edit hook does not intercept
- To deactivate, run `/unfreeze`
