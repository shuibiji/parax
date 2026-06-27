# Unfreeze Codex R2 Audit Report

**Auditor**: Claude (Opus 4.8) -- codex exec unavailable (auth expired), fallback to
Claude-only adversarial audit.
**Date**: 2026-06-28
**Scope**: `skills/unfreeze/` (template + built), `bin/parax-hooks.ts` FREEZE_STATE
constant + freezeDecision/checkFreeze, cross-ref with freeze skill.
**Method**: Read all source files, traced hook chain end-to-end, checked against
14-gate `scripts/skill-check.ts` (ALL PASS baseline), cross-referenced slash-command
naming conventions project-wide.

## Baseline (pre-audit gates)

```
14/14 ALL PASS (skill-check.ts)
```

## Known-pass items (not re-litigated)

| Item | Verdict |
|------|---------|
| State file path matches freeze (`~/.parax/freeze-dir.txt` = `FREEZE_STATE`) | PASS |
| Pure-prose design: delete state file, hook existing logic handles "no state = no restriction" | PASS |
| parax-hooks.ts has no unfreeze subcommand (hooks dispatch only `freeze` + `careful`) | PASS |
| No rename residue (tenet→parax, SF→parax) | PASS |

## Findings

### F1 [MEDIUM] Trigger-description gap -- three documented invocation phrases missing from triggers

**File**: `skills/unfreeze/SKILL.md.tmpl` (and built `SKILL.md`)
**Lines**: triggers frontmatter lines 11-12 vs body lines 79-80 (SKILL.md)

**Evidence**:

Triggers (only two lines):
```yaml
triggers:
  - unfreeze / unlock dir
  - 解冻 / 取消冻结
```

Body documents four distinct English invocation phrases:
```
Use when asked to "unfreeze", "unlock edits", "remove freeze", or "allow all edits".
```

Mapping:
- `unfreeze` → matches trigger line 1 ("unfreeze / unlock dir") ✓
- `unlock edits` → trigger has "unlock dir", not "unlock edits" ✗
- `remove freeze` → no matching trigger ✗
- `allow all edits` → no matching trigger ✗

Three of four documented English phrases lack trigger coverage. If the Claude Code
skill router uses keyword/substring matching against the `triggers` field, a user
typing "remove freeze" or "allow all edits" would NOT invoke this skill -- despite
the body explicitly instructing the LLM to use it for those phrases.

**Suggestion**: Either add the missing three phrases to the `triggers` list:
```yaml
triggers:
  - unfreeze / unlock dir / unlock edits
  - remove freeze / allow all edits
  - 解冻 / 取消冻结
```
Or remove them from the body prose so the documented contract matches the routing.

---

### F2 [MEDIUM] Slash command bare-name references may not resolve -- `tailor-` prefix missing

**Files**: `bin/parax-hooks.ts` lines 30-31, `skills/unfreeze/SKILL.md` lines 74/85/98/100,
`skills/freeze/SKILL.md` lines 5/124/134/148
**Lines**: project-wide (12+ occurrences)

**Evidence**:

Every reference to freeze/unfreeze across the project uses the bare frontmatter name
with `/` prefix:
- parax-hooks.ts: `"Use /unfreeze to lift."` (4 occurrences in error messages)
- unfreeze SKILL.md: `set by /freeze`, `written by /freeze`, `run /freeze`, `/freeze hook`
- freeze SKILL.md: `until /unfreeze`, `run /unfreeze`

However, the skills are registered in the Claude Code plugin system as:
- `tailor-freeze`
- `tailor-unfreeze`

The Skill tool doc says: "For plugin-namespaced skills use the fully qualified
`plugin:skill` form." Whether bare `/unfreeze` resolves to `tailor-unfreeze` depends
on Claude Code's slash-command resolution algorithm -- not confirmed.

**Consequence if broken**: Users following the error messages literally (`/unfreeze`)
would get "unknown command" instead of lifting the freeze. The freeze/unfreeze
lifecycle is a security boundary; a broken lift instruction leaves the user locked.

**Suggestion**: Test whether `/unfreeze` resolves to `tailor-unfreeze`. If it does
not, update ALL references (12+) to use the fully qualified `/tailor-unfreeze` or
`/tailor:unfreeze` form. The `parax-hooks.ts` error messages are the highest-risk
ones since they are shown to the user at the moment of blockage.

Note: the freeze skill hooks frontmatter already uses the correct internal form
(`command: "bun .../parax-hooks.ts freeze"` where `freeze` is a subcommand, not a
slash command) -- those references are correct and do not need changing.

---

### F3 [LOW] Zero automated test coverage for the freeze/unfreeze lifecycle

**Files**: (absence) no test files in `skills/unfreeze/`, no e2e tests found exercising
freeze→unfreeze→write-allowed
**Lines**: N/A

**Evidence**:

- `skills/unfreeze/` contains only `SKILL.md.tmpl` and `SKILL.md` (the built output)
- No `*.test.ts` or `*.spec.ts` found anywhere referencing `unfreeze`
- `bin/parax-hooks.ts` has `checkFreeze` and `freezeDecision` with zero covering tests
- The 14-gate `skill-check.ts` covers build/sync/comment/dead-command -- none verify
  runtime behavior of the freeze/unfreeze pair

The freeze/unfreeze pair constitutes an edit-restriction boundary. A minimal
integration smoke test (set boundary → write outside blocked → unfreeze → write
outside allowed) would catch regressions in the state-file contract or hook logic.

**Suggestion**: Add a single integration test that exercises the full lifecycle:
`freeze(path)` → `checkFreeze(path, outsidePath)` returns DENY → delete state file →
`checkFreeze(null, outsidePath)` returns PASS. This would live alongside
`bin/parax-hooks.ts` or in a new test file.

---

## Summary

```
3 findings: 2 MEDIUM, 1 LOW
Known-pass items: 4 (all verified)
Baseline gates: 14/14 ALL PASS (no regressions)
New critical/blocker: 0
```

All findings are documentation/routing gaps, not logic bugs. The core design
(state-file delete, existing hook handles "no state = no restriction") is sound.
The trigger gap (F1) and slash-command naming (F2) could cause the skill to fail to
activate for documented use cases depending on routing implementation details --
these are the highest-priority fixes.
