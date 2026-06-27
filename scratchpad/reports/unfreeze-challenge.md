# Unfreeze Skill — Adversarial Challenge Report

**Date:** 2026-06-28
**Scope:** `skills/unfreeze/SKILL.md.tmpl` + `skills/freeze/SKILL.md.tmpl` + `bin/parax-hooks.ts`
**Brief files:** `review-brief.md` and `review-brief-addendum.md` — **do not exist** (neither file nor `scratchpad/reports/` directory existed; created empty dir for this report).

---

## Challenge ①: State file path consistency — FREEZE vs UNFREEZE

### Evidence

| Source | Path written/read/deleted |
|---|---|
| `bin/parax-hooks.ts:152` — `FREEZE_STATE` constant | `` `${homedir()}/.parax/freeze-dir.txt` `` |
| `skills/freeze/SKILL.md.tmpl:66` — Setup step 2 | `echo "$FREEZE_DIR" > ~/.parax/freeze-dir.txt` |
| `skills/unfreeze/SKILL.md.tmpl:34` — Clear the boundary | `STATE=~/.parax/freeze-dir.txt` → `rm -f "$STATE"` |

### Verdict: **CLEAR — paths match.**

All three locations reference the same file: `~/.parax/freeze-dir.txt`. The freeze skill creates the directory (`mkdir -p ~/.parax`, line 65) before writing. Unfreeze deletes the file with `rm -f`. The hook reads from the same `FREEZE_STATE` path. No mismatch.

One nuance: `parax-hooks.ts` uses `homedir()` (Node API), while the skill tmpl files use `~` (shell expansion). Both resolve to the same user home directory on Linux/macOS. No divergence.

---

## Challenge ②: Does unfreeze call any parax-hooks.ts subcommand?

### Evidence

**parax-hooks.ts dispatch** (lines 162-205):
- `cmd === "freeze"` → handled (lines 165-189)
- `cmd === "careful"` → handled (lines 191-201)
- else → `"hooks: unknown subcommand (freeze | careful)\n"` + `process.exit(1)` (lines 203-204)

**No `unfreeze` subcommand exists in the dispatch.** The unfreeze skill never calls `parax-hooks.ts unfreeze` or any parax-hooks subcommand.

**unfreeze mechanism** (SKILL.md.tmpl lines 33-42):
```bash
STATE=~/.parax/freeze-dir.txt
if [ -f "$STATE" ]; then
  PREV=$(cat "$STATE")
  rm -f "$STATE"
  echo "Freeze boundary cleared (was: $PREV). Write/Edit allowed everywhere."
else
  echo "No freeze boundary was set."
fi
```

**unfreeze SKILL.md.tmpl lines 48-50** correctly explains the design:
> The enforcement chain: PreToolUse(Write|Edit) → `bin/parax-hooks.ts freeze` →
> `bin/parax-hooks.ts checkFreeze()`. Unfreeze removes the state file; the hook's
> existing logic handles "no state = no restriction" without any change.

### Verdict: **CLEAR — no subcommand needed.**

Unfreeze is correctly pure-bash. It deletes the state file; the existing hook logic (`readFreezeState()` at line 154-160: no file → `{ frozen: false, boundary: null }` → passes all checks) handles the rest without any code change. No residual reference to an "unfreeze subcommand" exists anywhere in the skill or the hook code.

### Minor finding (non-blocking): Naming inconsistency in docs vs code

| Doc says | Code actually does |
|---|---|
| freeze tmpl line 76: `` `bin/parax-hooks.ts checkFreeze()` `` | `main()` → `freezeDecision()` → `checkFreeze()` |
| unfreeze tmpl line 49: same reference | same chain |

`checkFreeze()` is the internal helper (line 44) that returns `"PASS" | "DENY"`. `freezeDecision()` is the wrapper (line 21) that converts that to the hook's JSON format `{} | { permissionDecision: "deny", message: "..." }`. The doc names the inner function rather than the entry-point wrapper. Semantically accurate (checkFreeze is indeed the function performing the boundary check), but technically imprecise. Not a bug, just a doc drift — the doc describes the *intent* rather than the *exact call chain*.

---

## Challenge ③: Rename residue (~/.tenet → ~/.parax)

### Evidence

```bash
grep -rn '\.tenet' skills/freeze/ skills/unfreeze/ bin/parax-hooks.ts
# Output: (no matches)
```

All three files reference only `.parax`. **No `.tenet` residue.**

### Verdict: **CLEAR.**

---

## Supplemental checks

### `rm -f` on a non-existent path — safe

The unfreeze script uses `rm -f "$STATE"` without a preceding `mkdir`. This is safe: `rm -f` on a non-existent file is a no-op (exit 0, no error). The freeze skill already creates `~/.parax/` on setup; even if that directory were somehow absent, `rm -f` handles it gracefully.

### Idempotency

Both paths through unfreeze are idempotent:
- No state file → "No freeze boundary was set." (no-op)
- State file exists → deleted, "Freeze boundary cleared."

Re-running unfreeze after unfreeze just hits the first path. No double-delete issue, no error state.

### `PREV=$(cat "$STATE")` — safe for whitespace

The freeze skill's Setup ensures the boundary path is written as a single line (no `echo -n`, but `echo "$FREEZE_DIR"` produces one line with a trailing newline). When unfreeze reads it with `cat`, the `$PREV` variable captures the path including the newline. The echo output `"Freeze boundary cleared (was: $PREV)."` will have a line break in the middle of the output, which is slightly ugly but functionally harmless. No data loss risk — `rm -f` uses the exact path string.

### No missing guard: what if the hook is unregistered?

The freeze skill's frontmatter (lines 16-21) declares the hook:
```yaml
hooks:
  PreToolUse:
    - matcher: "Write|Edit"
      hooks:
        - type: command
          command: "bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-hooks.ts freeze"
```

Unfreeze explicitly notes (line 44): "The /freeze hook is still registered in the freeze skill's frontmatter `hooks` field — it will simply allow everything since no state file exists." This is accurate: the hook stays registered, but without the state file, `readFreezeState()` returns `{ frozen: false }`, and `main()` writes `{}` (PASS) immediately (line 177). No unnecessary hook churn, no stale guard.

---

## Overall verdict

**The unfreeze skill is functionally correct.** All three challenge axes clear:

1. State file path is consistent across freeze/unfreeze/hook — no silent mismatch.
2. No unfreeze subcommand needed or referenced — pure file-deletion design is correct.
3. No `.tenet` rename residue.

**One low-severity note:** `checkFreeze()` vs `freezeDecision()` naming in docs (doc says `checkFreeze` as the hook entry point; code uses `freezeDecision` as the wrapper). Doc fix optional, does not affect correctness.
