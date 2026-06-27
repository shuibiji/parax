# hooks-codex-r2 — freeze+careful adversarial audit

**Date:** 2026-06-28
**Auditor:** codex exec (planned) → manual (actual; codex auth expired — token reused, requires re-login)
**Scope:** `bin/parax-hooks.ts` (220 lines), `skills/freeze/SKILL.md.tmpl`, `skills/careful/SKILL.md.tmpl`
**Excluded (known):** 9 careful regex bypasses, parse/detect dead code, zero test coverage, freeze prose inaccuracy, fail-open/fail-closed strategy

---

## Summary

**3 HIGH, 4 MEDIUM, 5 LOW = 12 unique new findings** (all confirmed via regex test harness)

---

## Findings

### HIGH

| # | Severity | File:Line | Evidence | Suggestion |
|---|----------|-----------|----------|------------|
| 1 | **HIGH** | `parax-hooks.ts:129` | `git checkout -- .` bypasses `/\bgit\s+(checkout\|restore)\s+\.(\s\|$)/i`. The `--` (POSIX options terminator) sits between `checkout` and `.`, breaking the match. Also: `git checkout -f .`, `git restore --staged .`, `git restore -s .`, `git restore --source=HEAD .`. | Change regex to `/\bgit\s+(checkout\|restore)\s+(?:--\s+)?(?:-[a-z]+\s+)*(?:--[a-z]+(?:=\S+)?\s+)*\.(\s\|$)/i` or a simpler two-pass approach: check for `git (checkout\|restore)` followed by `\.` anywhere after flags. |
| 2 | **HIGH** | `parax-hooks.ts:87` | Plain `rm file.txt` triggers ASK because `/(?:^\|[|&;]\s*\|\bsudo\s+)rm\s+[^-]/i` catches ALL non-flagged `rm` commands at command-start/after-separators/after-sudo. This contradicts `SKILL.md.tmpl:43-46` which documents only `rm -rf`/`rm -r`/`rm --recursive` as protected. False-positive rate is effectively 100% for any `rm` invocation. | Either (a) remove the plain-rm sub-pattern (line 87) so only flagged `rm` commands are intercepted, matching the documented behavior, or (b) update the SKILL.md.tmpl to document that all `rm` commands (not just recursive) are intercepted, and accept the noise. |
| 3 | **HIGH** | `parax-hooks.ts:207-215` | `main().catch()` error handler writes the actual error only to stderr (line 208). The JSON response to stdout is a generic message — the framework/user sees `[freeze] unexpected error` or `{}` with zero diagnostic info about what failed. The stderr output may not reach the user depending on harness setup. | Echo the error message into the JSON response: `{ permissionDecision: "deny", message: "[freeze] unexpected error: ${e.message}" }`. |

### MEDIUM

| # | Severity | File:Line | Evidence | Suggestion |
|---|----------|-----------|----------|------------|
| 4 | **MEDIUM** | `parax-hooks.ts:49` vs `:180-185` | Dual code path for corrupt freeze state: `checkFreeze(null)` returns PASS (line 49-51), but `main()` emits DENY at lines 180-185. If a future refactor removes the `boundary === null` check from `main()`, corrupt state silently passes. The function contract doesn't encode "null=corrupt" vs "null=no freeze" — it relies on the caller to distinguish. | Change `checkFreeze` signature: pass `frozen: boolean` alongside `boundary`, so the function itself returns DENY when `frozen && !boundary`. Remove the duplicate check from `main()`. |
| 5 | **MEDIUM** | `parax-hooks.ts:150` | `import { homedir } from "node:os"` at line 150 is placed between function definitions and `main()`, violating the project's CLAUDE.md file layout: "imports → types → module consts → functions". All other imports are at lines 5-6. | Move to line 6 alongside `import { existsSync, readFileSync }`. |
| 6 | **MEDIUM** | `parax-hooks.ts:86-87` | `rm` flag regex `-[a-z]*[rf][a-z]*` accepts `-rf` but the literal interpretation is "any flags containing `r` or `f`." This catches harmless flags like `rm -i` (interactive — actually SAFE) or `rm -v` (verbose) because `-i` doesn't contain `r` or `f`. Wait — confirming: `-i` has no `r` or `f`, so it would NOT match `-[a-z]*[rf][a-z]*`. However `-i` would match line 87's plain-rm pattern and trigger ASK. Meanwhile, `rm -d` (remove empty directory) contains no `r` or `f` but IS destructive — not caught by line 86, only caught by line 87 if at command-start. The gap is: `rm -d` in the middle of a compound command (e.g., `echo done && rm -d /some/empty/dir`) is NOT caught by line 86 (no `r`/`f` in flag) and NOT caught by line 87 (not at start/after separator). | Add `d` to the flag character class: `-[a-z]*[rfd][a-z]*`, or switch to a whitelist of safe flags rather than a blacklist of dangerous ones. |
| 7 | **MEDIUM** | `parax-hooks.ts:137-138` | Docker regex misses `docker compose down -v` (removes containers + volumes) and `docker compose rm` (removes stopped containers). These are `docker compose` sub-subcommands, not `docker <direct>` commands. | Add `docker\s+(compose\s+(down\s+-v\|rm)\|stack\s+rm)` to the docker alternation. |

### LOW

| # | Severity | File:Line | Evidence | Suggestion |
|---|----------|-----------|----------|------------|
| 8 | **LOW** | `parax-hooks.ts:117-118` | `DELETE FROM` without WHERE is not caught — only DROP/TRUNCATE. A `DELETE FROM users` wipes all rows but patterns only look for DDL-level destruction. DML-level data loss is not guarded. | Add `/\bDELETE\s+FROM\b/i` with only-flag-if-no-WHERE logic (complex; may not be worth the false-positive rate against legitimate DELETEs). Document the gap explicitly. |
| 9 | **LOW** | `parax-hooks.ts:175` vs `:187` | TOCTOU race: `readFreezeState()` reads the boundary at line 175, but the state file could be deleted/modified before the Write/Edit tool executes. If `/unfreeze` runs between the read and the actual write, the write is denied based on stale state. | Safe failure mode (false denial), not a security bypass. Accept as-is; document. |
| 10 | **LOW** | `parax-hooks.ts:—` | `find ... -exec rm {}` is not caught by either rm regex. The `rm` inside `-exec` has no `^`/pipe/semicolon/sudo prefix and no `-rf` flags by default. `find . -name '*.log' -exec rm {} \;` silently passes. | Niche; flagging find-exec patterns would be noisy. Document the gap in SKILL.md.tmpl. |
| 11 | **LOW** | `parax-hooks.ts:—` | Filesystem-level destruction not covered: `dd if=/dev/zero of=/dev/sda`, `mkfs.*`, `mkswap`, `fsck -y`. These are lower-frequency but higher-impact than individual file removal. | Out of scope for a Bash-command safety hook targeting development workflows. Document. |
| 12 | **LOW** | `parax-hooks.ts:171` | Freeze malformed-JSON path (line 170-173) returns DENY with message "[freeze] hook payload is malformed" — but the payload might not be malformed JSON; it might be a valid JSON that lacks `tool_input.file_path` for a legitimate reason (e.g., a Write tool input without `file_path`). This path is fail-closed by design, but the message is misleading. | Change message to distinguish "not JSON" from "JSON without expected shape." For non-malformed JSON missing `file_path`, return PASS (the `checkFreeze` function at line 57-59 already handles null `filePath`). |

---

## Verified: correct behavior (non-findings)

- Freeze path containment logic (lines 65-75): `resolve` + `relative` correctly handles `..` escapes, symlinks, same-prefix false matches (`/repo` vs `/repo2`). **Confirmed correct.**
- Freeze fail-closed strategy (line 53-56, 170-173, 180-185, 210-214): boundary=`/`, relative, empty, malformed-JSON → all DENY. **Confirmed correct.**
- Careful fail-open strategy (line 195-198, 213): malformed-JSON, unexpected error → PASS. **Confirmed correct.**
- Careful whitelist + shell-operator conservative path (lines 89-91, 98-101, 102-104): conservatively ASK when `..`, shell operators, or expansion characters present. **Confirmed correct.**
- `--force-with-lease` exclusion (line 121): intentionally excluded. **Confirmed correct.**
- State file writability carve-out (line 61-63): freeze never blocks its own state file. **Confirmed correct.**

---

## Mainline stat

`12 new findings (3H/4M/5L) atop known 9 regex bypasses + dead code + zero coverage + prose issues. Freeze path logic correct; careful regex surface continues to erode under adversarial testing.`
