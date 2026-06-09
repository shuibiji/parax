---
name: unfreeze
description: |
  Lift the directory freeze set by /freeze. Deletes the state file; takes effect
  immediately. Idempotent (no active freeze = no-op).
  Use when asked to "unfreeze", "unlock dir", 解冻, 取消冻结.
allowed-tools:
  - Bash
  - Read
triggers:
  - unfreeze / unlock dir
  - 解冻 / 取消冻结
preamble-tier: 1
metadata:
  sf-type: auxiliary
  sf-module: unfreeze
  version: "1.0.0"
---

<!-- PREAMBLE (tier 1) -->
<!-- preamble:env -->
Resolve the project slug ONCE at entry: `slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")` and reuse it for every per-project store path (profile/timeline/learnings under projects/{slug}/).
Voice: lead with the point, concrete, no AI-vocab. Completion status: DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT.
<!-- /PREAMBLE -->

Remove the edit restriction set by `/freeze`, allowing Write/Edit to all directories
again. Idempotent — no active freeze = no-op.

## When to invoke this skill

Use when you want to widen edit scope without ending the session.
Use when asked to "unfreeze", "unlock edits", "remove freeze", or "allow all edits".

## Clear the boundary

The freeze state lives at `~/.strictest-father/freeze-dir.txt` (a single absolute path
written by /freeze). Run:

```bash
STATE=~/.strictest-father/freeze-dir.txt
if [ -f "$STATE" ]; then
  PREV=$(cat "$STATE")
  rm -f "$STATE"
  echo "Freeze boundary cleared (was: $PREV). Write/Edit allowed everywhere."
else
  echo "No freeze boundary was set."
fi
```

Tell the user the result. The /freeze hook is still registered in the freeze skill's frontmatter `hooks` field
— it will simply allow everything since no state file exists (PASS on all paths). To
re-freeze, run `/freeze` again.

The enforcement chain: PreToolUse(Write|Edit) → `skills/freeze/scripts/check-freeze.ts` →
`lib/write-guard.ts checkFreeze()`. Unfreeze removes the state file; the hook's
existing logic handles "no state = no restriction" without any change.
