# careful skill — adversarial challenge report

**Date:** 2026-06-28
**Reviewer:** adversarial challenge agent
**Scope:** `skills/careful/SKILL.md` + `bin/parax-hooks.ts` (checkCareful, carefulDecision, main dispatch)

## Note on review briefs

`review-brief.md` and `review-brief-addendum.md` do not exist on disk at the expected paths (`scratchpad/reports/`). No files matching `*brief*` found anywhere in the repo. The challenge was conducted from the skill source and prior session context alone.

---

## ① Regex audit: `checkCareful()` DANGEROUS patterns

File: `bin/parax-hooks.ts:78-146`

### Confirmed false negatives (dangerous commands NOT caught)

| Command | Gap | Severity |
|---------|-----|----------|
| `git push -uf origin main` | `-uf` = `--set-upstream --force`; regex `(^|\s)-f\b` cannot match `-uf` because `^`/`\s` precedes `-f`, but `-uf` has `u` before `f` not `^`/`\s` | Medium |
| `git push -fu origin main` | Same root cause; `-f` in `-fu` is followed by `u` (word char), so `\b` after `f` fails | Medium |
| `git push --force-with-lease --force origin main` | The `--force-with-lease` exclusion (`!/--force-with-lease/.test(cmd)`) is a blanket skip — ANY command containing `--force-with-lease` is silently allowed, even if it ALSO contains `--force` or `-f`. The bypass check should verify `--force-with-lease` is the sole force flag | Medium-High |
| `git checkout -- .` | Regex `git\s+(checkout|restore)\s+\.(\s|$)` requires `.` directly after whitespace; `--` separator blocks match. Same effect as `git checkout .` (discards all unstaged changes) | Medium |
| `git restore --staged .` | Same regex gap — `--staged` flags block the match for `.` | Medium |
| `k delete pod/foo` | Only matches `kubectl`; misses `k` (standard kubectl alias) | Low-Medium |
| `DROP SCHEMA public CASCADE` | Regex only catches `DROP TABLE` / `DROP DATABASE`; `DROP SCHEMA` destroys all tables/views/functions in one schema | Medium |
| `docker compose down -v` | Not in docker patterns; `-v` removes named volumes (persistent data) | Low-Medium |
| `docker image rm myimg` | Pattern catches `rmi` but not `image rm` (equivalent command) | Low |
| `docker builder prune` | Not in docker patterns; removes build cache | Low |

All false negatives above were confirmed via `ctx_execute` regex testing.

### Confirmed false positives (harmless commands that ARE caught)

| Command | Why caught | Severity |
|---------|-----------|----------|
| `echo "don't rm -rf /"` | Regex `\brm\s+(-[a-z]*[rf]` matches `rm -rf` inside the string literal; regex has no awareness of quoting | Low |
| `git commit -m "remove rm -rf call"` | Same — `rm -rf` inside a commit message triggers the rm match | Low |
| `rm file.txt` (non-recursive, non-force) | The second pattern `(?:^|[|&;]\s*|\bsudo\s+)rm\s+[^-]` catches ANY `rm` at command start, `sudo rm`, or after `|&;`. Simple `rm single_file.txt` triggers ASK unnecessarily | Low-Medium |
| `npm rm lodash` | Caught by the first rm pattern? No — `npm rm` has no destructive flag. But `npm rm` matches `rm\s+[^-]`? The `npm rm` check: the regex `\brm\s+` has `\b` word boundary before `rm`. In `npm rm`, `m` is a word char before `r`, so `\b` fails. Actually confirmed: `npm rm lodash` is NOT caught. Good. |

### Additional notes on rm pattern

The `rm` target extraction regex at line 94:
```
cmd.replace(/.*\brm\s+(?:-[a-z]*\s+|--recursive\s+)*/i, "")
```
The `(?:-[a-z]*\s+|--recursive\s+)*` alternation does not include `--force\s+`. So `rm --force -r some_dir` would strip `--force` but leave `-r` in the remaining string, corrupting the target list. This is a minor extraction bug — the regex should also strip `--force\s+` from the flag prefix.

### Good catches (confirmed working)

- `rm -R dir` / `rm -Rf dir` — caught (the `i` flag handles uppercase)
- `rm -r -f dir` — caught (matches `-r` individually)
- `sudo rm -rf /` — caught
- `echo x && rm -rf dir` — caught (shell operator check triggers conservative ASK)
- Plain `rm file.txt` at command start — caught (as designed, though debatably overly broad)
- `sudo kubectl delete pod/x` — caught

---

## ② Fail-open on bad payload — design decision or mistake?

### What the code does

`bin/parax-hooks.ts:191-198` (careful path):
```typescript
if (cmd === "careful") {
    let input: { tool_input?: { command?: string } } = {};
    try {
      input = JSON.parse(await Bun.stdin.text());
    } catch {
      process.stdout.write(JSON.stringify({}));  // ← fail-open: returns allow
      return;
    }
    ...
```

`bin/parax-hooks.ts:207-215` (top-level crash handler):
```typescript
main().catch((e) => {
    ...
    if (cmd === "freeze") {
      process.stdout.write(JSON.stringify({ permissionDecision: "deny", ... }));
    } else {
      process.stdout.write(JSON.stringify({}));  // ← non-freeze = fail-open
    }
  });
```

### Verdict: DESIGN DECISION, documented

SKILL.md line 120: "unparseable command → {} (PASS, fail-open — never block normal work)"

The asymmetry between freeze (fail-closed) and careful (fail-open) is intentional:
- **freeze** is a hard boundary — if the hook can't validate, don't write
- **careful** is a soft guard — if the hook can't parse input, don't block

### gstack comparison

Gstack not cloned locally (memory `[[gstack-source-and-logging]]` notes `garrytan/gstack`). From prior memory, gstack's review skill uses soft readiness checks (ship if uncertain), not hard gates. The fail-open-for-soft-guards pattern is consistent with gstack's philosophy. No evidence this is a mistake.

### Risk assessment

The fail-open path is exercised when:
1. Stdin is malformed JSON (hook harness bug, very rare)
2. The Bun runtime crashes inside `main()` (extreme edge case)

The probability of either event masking a truly destructive command is extremely low — the hook would need to both receive a destructive command AND experience a JSON parse failure simultaneously.

**Recommendation:** Keep the design, but consider logging to stderr when fail-open activates, so an operator can detect repeated failures: `console.warn("[careful] malformed payload, allowing command (fail-open)")`. Currently the catch block is silent.

---

## ③ `parax-codex parse/detect` callers — confirmed vs. claimed

### What SKILL.md claims

SKILL.md line 130:
```
<!-- tools: bin/parax-codex.ts detect bin/parax-codex.ts parse -->
```

### What actually exists

The `detect` and `parse` subcommands are **implemented** in `bin/parax-codex.ts:232-267` but have **zero callers** in the current codebase.

Full search across all `.ts` and `.sh` files:
- `gen-outside-voice.ts:24` — references `parax-codex.ts probe` + `parax-codex.ts run review`
- `gen-review-adversarial-step.ts:52-64` — references `parax-codex.ts probe` + `parax-codex.ts run challenge` + `parax-codex.ts run review`
- No file invokes `parax-codex.ts detect` or `parax-codex.ts parse`

### Verdict

The `tools:` declarations in SKILL.md line 130 **reference dead code** — `detect` and `parse` are defined in `bin/parax-codex.ts` but have no consumption path. The reference may be:
1. Forward-looking (planned future use)
2. Stale (removed consumers but tools declaration left in)
3. Incorrect (tools that belong to a different skill)

The `run` and `probe` subcommands DO have real consumers.

---

## ④ Dispatch correctness: careful vs. freeze in shared `main()`

### Structure

`bin/parax-hooks.ts:162-205` uses two independent `if` blocks with `return` in each:

```typescript
if (cmd === "freeze") {
    // ... all freeze logic ...
    process.stdout.write(...);
    return;   // ← early return
}

if (cmd === "careful") {
    // ... all careful logic ...
    process.stdout.write(...);
    return;   // ← early return
}

process.stderr.write("hooks: unknown subcommand (freeze | careful)\n");
process.exit(1);
```

### Verdict: CORRECT — no cross-contamination

- `cmd === "freeze"` → enters freeze block only, processes, returns before careful check
- `cmd === "careful"` → enters careful block only, processes, returns before error exit
- Any other cmd → error and exit(1)

The error handler at lines 207-215 also correctly distinguishes:
- freeze crash → `permissionDecision: "deny"` (fail-closed)
- non-freeze crash → `{}` (fail-open)

### Minor style note

Using `else if` instead of two independent `if` blocks would make the mutual exclusion structurally obvious rather than relying on `return` to prevent fall-through. The current pattern works correctly but is a maintenance hazard — if someone removes a `return` in the freeze block (e.g., during refactoring), the function would silently fall through to the careful check and then the error exit. This is low-risk given the code size but worth noting.

---

## Summary

| Focus area | Verdict | Criticality |
|------------|---------|-------------|
| ① Regex false negatives | 9 gaps found (confirmed by regex testing). Most severe: `DROP SCHEMA`, `git push -uf`/`-fu`, `--force-with-lease` bypass when combined with `--force` | Medium |
| ① Regex false positives | 3 found (echo strings, git commit messages, bare `rm file.txt`). Low impact | Low |
| ② Fail-open design | Confirmed intentional and documented. Minor: silent failure could use stderr logging | Low |
| ③ parse/detect callers | **Dead code** — defined in parax-codex.ts but zero callers; SKILL.md `tools:` declaration references unused subcommands | Medium |
| ④ Dispatch correctness | Correct — no cross-contamination. Minor: structural hazard from independent `if` instead of `else if` | Low |

### Top fixes (by impact/effort ratio)

1. **Fix `--force-with-lease` bypass** — change the exclusion from "has `--force-with-lease` anywhere" to "the matched force flag IS `--force-with-lease`". Currently `git push --force-with-lease --force origin main` is silently allowed.
2. **Add `DROP SCHEMA`** to the SQL pattern — one additional alternation: `DROP\s+(TABLE|DATABASE|SCHEMA)`.
3. **Fix `git push -uf`/`-fu`** — the `-f` sub-pattern `(^|\s)-f\b` should also match `-[a-z]*f\b` to catch combined short flags.
4. **Fix `git checkout -- .` / `git restore --staged .`** — make the `.` match tolerant of intervening `--` and flag arguments.
5. **Remove or verify `tools:` declarations** — either wire up consumers for `parax-codex detect`/`parse` or remove the stale `tools:` comment from SKILL.md.
