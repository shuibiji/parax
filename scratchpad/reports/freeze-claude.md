# Freeze unit — adversarial review (Claude)

**Reviewer**: Claude (read-only adversarial)  
**Date**: 2026-06-28  
**Scope**: `bin/parax-hooks.ts` freeze subcommand + `skills/freeze/SKILL.md.tmpl`  
**Verdict**: PASS with 2 minor notes (no blockers)

---

## 1. Fail-closed correctness (payload bad / state file corrupted)

### 1a. Malformed payload

`bin/parax-hooks.ts:168-173` — JSON.parse catch:

```typescript
} catch {
  process.stdout.write(
    JSON.stringify({ permissionDecision: "deny", message: "[freeze] hook payload is malformed — denying write (fail-closed)." }),
  );
  return;
}
```

**Confirmed**: malformed hook payload → `permissionDecision: "deny"`. Fail-closed. No bypass.

**Comparison with careful subcommand** (`bin/parax-hooks.ts:195-197`): careful's malformed payload returns `{}` (PASS). This is deliberate — careful is an advisory ask, freeze is a hard deny. Asymmetric behavior matches design intent.

### 1b. Empty/corrupted state file

Two-layer defense:

**Layer 1 — `readFreezeState()`** (`bin/parax-hooks.ts:154-160`):
```typescript
const b = readFileSync(FREEZE_STATE, "utf8").trim();
return { frozen: true, boundary: b.length > 0 ? b : null };
```
Empty file → `boundary: null`.

**Layer 2 — `main()` guard** (`bin/parax-hooks.ts:180-185`):
```typescript
if (boundary === null) {
  process.stdout.write(
    JSON.stringify({ permissionDecision: "deny", message: "freeze state file exists but is empty (corrupted) — denying write (fail-closed)." }),
  );
  return;
}
```

**Confirmed**: empty state file → deny. Fail-closed. No bypass.

**Edge case — whitespace-only file**: `trim()` converts `"   \n  "` to `""`, same as empty → `boundary: null` → deny. Correct.

### 1c. Boundary truly blocks writes

`checkFreeze()` (`bin/parax-hooks.ts:44-76`):

```typescript
const b = resolve(boundary);
const f = resolve(filePath);
if (f === b) { return "PASS"; }
const rel = relative(b, f);
const inside = rel.length > 0 && !rel.startsWith("..") && !isAbsolute(rel);
return inside ? "PASS" : "DENY";
```

Tested mentally:

| boundary | filePath | result | correct? |
|----------|----------|--------|----------|
| `/repo/src/` | `/repo/src/foo.ts` | `rel="foo.ts"`, `inside=true` → PASS | yes |
| `/repo/src/` | `/repo/other/file.ts` | `rel="../other/file.ts"`, starts with `..` → DENY | yes |
| `/repo/src/` | `/repo/src2/file.ts` | `rel="../src2/file.ts"`, starts with `..` → DENY | yes |
| `/repo/src/` | `/repo/src/../etc/passwd` | resolve normalizes → `/repo/etc/passwd`, `rel="../etc/passwd"` → DENY | yes |
| `/repo/src/` | `/repo/src` (same, no trailing slash) | `f === b` after resolve → PASS | note⚠ |
| `"/"` | any | `boundary === "/"` → DENY (`checkFreeze:53`) | yes |
| `"src/"` (relative) | any | `!isAbsolute(boundary)` → DENY (`checkFreeze:53`) | yes |

**⚠ Minor note (theoretical)**: When `filePath` resolves to exactly the boundary directory (e.g., boundary=`/repo/src/`, file=`/repo/src`), the `f === b` check at line 70 returns PASS. This would allow Write to the directory path itself. In practice, Write/Edit tools always target files (not directories), so this code path is unreachable. Not a real bypass.

**`../` escape**: `resolve()` normalizes away `..` before `relative()` runs. Confirmed blocked.

---

## 2. FREEZE_STATE path after rename

Path consistency audit across all three locations:

| Location | Path string |
|----------|------------|
| `bin/parax-hooks.ts:152` | `` `${homedir()}/.parax/freeze-dir.txt` `` |
| `skills/freeze/SKILL.md.tmpl:66` | `~/.parax/freeze-dir.txt` |
| `skills/unfreeze/SKILL.md.tmpl:34` | `~/.parax/freeze-dir.txt` |

**Confirmed**: All three reference the exact same file. The project rename (tenet→parax) is correctly reflected everywhere. No stale path.

**Directory creation**: freeze SKILL.md.tmpl Setup step 2 has `mkdir -p ~/.parax` before writing. Hook's `readFreezeState()` handles missing file gracefully (`existsSync` → `{frozen: false}`). Race-safe: if dir doesn't exist, not-frozen is the correct answer.

---

## 3. `parax-hooks.ts check` ghost subcommand

**Finding: No ghost exists.**

The dispatch (`bin/parax-hooks.ts:162-204`) only handles `freeze` and `careful`:

```typescript
if (cmd === "freeze") { ... }
if (cmd === "careful") { ... }
process.stderr.write("hooks: unknown subcommand (freeze | careful)\n");
process.exit(1);
```

Full-codebase search for `parax-hooks.*check` (as a subcommand invocation):

```
grep -rn "parax-hooks.*check" → zero matches for subcommand invocation
```

All `check` references found are to the **function** `checkFreeze()` (e.g., `SKILL.md:130` — `bin/parax-hooks.ts checkFreeze()`), which is the internal function name, not a subcommand. The `e2e-walk.ts` `check()` function is a test assertion helper, unrelated.

**No stale reference to a nonexistent `check` subcommand exists in the codebase.** This concern is a confirmed non-issue.

Unknown subcommand handling is correct: stderr message + exit 1. The `main().catch()` handler at line 207-213 also handles unexpected errors properly for the freeze path (fail-closed deny).

---

## 4. Chinese trigger words vs prose

`skills/freeze/SKILL.md.tmpl` frontmatter:

```yaml
triggers:
  - freeze dir / lock dir
  - restrict writes
  - 冻结目录 / 只允许改
```

"冻结目录" appears in:
- `triggers:` field — as a trigger (correct)
- `description:` field — descriptive metadata (expected)
- `## When to invoke this skill` body — prose explaining when to use (correct)

**Confirmed**: "冻结目录" is properly registered as a trigger AND appears in descriptive prose. No trigger-only ghost, no prose-only fake trigger. No mismatch.

Similarly for unfreeze: "解冻 / 取消冻结" is in both `triggers:` and body prose.

---

## 5. Code rationality (over-engineering / boundary bugs)

### Architecture assessment

The freeze subsystem spans ~75 lines (checkFreeze 32 + freezeDecision 12 + readFreezeState 7 + main dispatch 25). Structure:

```
readFreezeState()     — read 1-line file → {frozen, boundary}
checkFreeze()         — path prefix check with resolve+relative
freezeDecision()      — checkFreeze result → HookDecision JSON
main()                — dispatch + input parse + 3 guard clauses
```

**Not over-engineered.** Four functions, single responsibility each. The `freezeDecision` wrapper is thin but justified — it isolates the HookDecision JSON shape from the pure logic of `checkFreeze`.

### `freezeDecision` type signature

```typescript
function freezeDecision(
  boundary: string | null,   // null at type level
  filePath: string | null,
  stateFile?: string,
): HookDecision
```

`boundary: string | null` is broader than the call site — `main()` already guards `boundary === null` (deny early) before calling `freezeDecision`. The null case in `checkFreeze` (line 49: `if (!boundary) return "PASS"`) is therefore dead code for the freeze path but serves as a belt-and-suspenders defense. Not a bug, but the type could be tightened to `string` at the `freezeDecision` level.

### `stateFile` comparison (line 61)

```typescript
if (stateFile && filePath === stateFile) {
  return "PASS";  // state file itself always writable
}
```

Uses raw string equality. `stateFile` is `` `${homedir()}/.parax/freeze-dir.txt` `` (hardcoded). `filePath` comes from hook payload's `tool_input.file_path`. Claude Code provides clean absolute paths in hook payloads, so this works. A defensive improvement would be `resolve(filePath) === resolve(stateFile)`, but the current code is correct in practice.

**Note**: The unfreeze skill uses Bash (`rm -f`), not Write, to delete the state file. This `stateFile` bypass is a defense-in-depth measure for edge cases; it is not on the primary unfreeze code path.

### `f === b` directory match (line 70-72)

```typescript
const b = resolve(boundary);
const f = resolve(filePath);
if (f === b) { return "PASS"; }
```

This allows writing to the path that exactly matches the boundary directory. After `resolve()`, both paths are normalized (no trailing slash). In practice, Write/Edit tool payloads always provide file paths (not directory paths), so this is unreachable. Remains a theoretical edge.

---

## Coverage gap: no tests

`codegraph_explore` flags:

> `checkFreeze` — ⚠️ no covering tests found  
> `freezeDecision` — ⚠️ no covering tests found  
> `HookDecision` — ⚠️ no covering tests found

No unit tests or e2e tests exercise the freeze hook logic. The `checkFreeze` function is pure and deterministic (path arithmetic, no I/O inside the core logic), making it highly testable. A unit test covering the boundary cases in the table above would turn the mental trace into machine-enforced verification.

**Recommendation**: Add a `test/freeze.test.ts` covering at minimum: normal inside, normal outside, `../` escape, exact match, relative boundary, `"/"` boundary, null filePath. Low cost, high confidence gain.

---

## Summary

| Concern | Verdict | Detail |
|---------|---------|--------|
| Payload bad → fail-closed | PASS | `JSON.parse` catch → deny |
| State file empty → fail-closed | PASS | `boundary === null` guard → deny |
| Boundary blocks outside writes | PASS | `resolve` + `relative` correct; `../` escapes blocked |
| FREEZE_STATE path after rename | PASS | All 3 locations consistent: `.parax/freeze-dir.txt` |
| Ghost `check` subcommand | NON-ISSUE | No reference exists; dispatch handles unknown correctly |
| Chinese trigger words | PASS | "冻结目录" in both triggers + prose |
| Code rationality | PASS | 75 lines, 4 functions, no over-engineering |
| Tests | GAP | Zero test coverage for checkFreeze/freezeDecision |
| `f === b` directory match | NOTE | Theoretical pass on writing to boundary path; unreachable in practice |
| `stateFile` raw string compare | NOTE | Works in practice; `resolve()` on both would be more defensive |
