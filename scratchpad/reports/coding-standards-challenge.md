# coding-standards skill: adversarial challenge report

**Date:** 2026-06-28
**Scope:** `skills/coding-standards/` + all consumers (implement, review)
**Method:** file-by-file reference tracing, grep for LOAD patterns, generator cross-reference

---

## 1. Reference chain audit — who LOADs each .md

### Files under references/

| # | File | Size | On disk |
|---|------|------|---------|
| 1 | `checklist.md` | 8600 B | yes |
| 2 | `correctness.md` | 938 B | yes |
| 3 | `data-migration.md` | 3292 B | yes |
| 4 | `engineering.md` | 1115 B | yes |
| 5 | `maintainability.md` | 1554 B | yes |
| 6 | `performance.md` | 866 B | yes |
| 7 | `security.md` | 2937 B | yes |
| 8 | `testing.md` | 1050 B | yes |

### LOAD matrix (declared vs actual)

**SKILL.md (manifest) declares:**

| File | Declared read-by |
|------|-----------------|
| `checklist.md` | implement only |
| `correctness.md` | review, implement |
| `engineering.md` | review, implement |
| `maintainability.md` | review, implement |
| `testing.md` | review, implement |
| `security.md` | review, implement |
| `performance.md` | review, implement |
| `data-migration.md` | review, implement |

**Actual LOAD sites:**

- **`implement/SKILL.md`** (lines 339-354): Explicitly LOADs `checklist.md` unconditionally. Then uses the ghost selector `按 scope 和 stats 选择清单` to pick domain checklists. Falls back to ALL if selector unavailable. Path: `${CLAUDE_PLUGIN_ROOT}/skills/coding-standards/references/<name>.md`.

- **`review/SKILL.md`** (lines 411-481, injected via `REVIEW_PARALLEL_CHECKLISTS`): Always LOADs `testing.md` + `maintainability.md`. Code change triggers `correctness.md` + `engineering.md`. Scope hits trigger `security.md` / `performance.md` / `data-migration.md`. Path: `${CLAUDE_PLUGIN_ROOT}/skills/coding-standards/references/<name>.md`.

- **`gen-review-parallel-checklists.ts`** (line 25): Defines the path template `${CLAUDE_PLUGIN_ROOT}/skills/coding-standards/references/<name>.md` — this is the SINGLE source of the path pattern, embedded into both review and (via the same logic) implement.

### Phantom references: 0

No existing file under `references/` is requested by name anywhere in the codebase without existing. Verified with:

```
grep -rn "adversarial\.md" → zero hits
grep -rn "references/<nonexistent>" → zero hits
```

Each of the 8 files is explicitly reachable from at least one consumer path.

**Note on `adversarial.md`:** A prior version (memory-captured 2026-06-26) contained a conditional reference `${CLAUDE_PLUGIN_ROOT}/skills/coding-standards/references/adversarial.md` with the escape clause "(if it exists; else run raw)". The current code (2026-06-28) has **zero** references to `adversarial.md` — the adversarial step now uses `"checklist":"adversarial"` as a JSON label only, not a file path. The file was never created. **No phantom, no leak.**

### Orphan files: 0

All 8 files under `references/` are LOADable through at least one consumer path. None sit unreferenced. Verified by checking every `.md` in the directory against the LOAD matrix above.

---

## 2. Conflict/duplication: checklist.md vs CLAUDE.md

### 2a. Curly brace rule

| Source | Text |
|--------|------|
| `CLAUDE.md:27` | "All control statements use braces (`curly: all`, enforced by ESLint)." |
| `checklist.md` | No curly brace rule exists. |

**Verdict: NO CONFLICT.** CLAUDE.md has a parax-specific, machine-enforced rule. checklist.md is a universal floor and does not mention braces. The two sources govern different scopes and do not contradict.

### 2b. Comment quality rules

| Source | Text |
|--------|------|
| `CLAUDE.md` | "Comments use TSDoc (`/** */`): one-line purpose; `@param`/`@returns` where they add value; note side effects. Inline comments explain *why*, never restate code. Skip comments on trivial code." + content bans (no external refs, history traces, spec IDs). |
| `engineering.md` | "Comment quality — do comments explain *why*, not restate *what*; any filler/obvious comments that better code would obviate." |

**Verdict: CONSISTENT, no conflict.** Both agree on "explain why, not what." The CLAUDE.md adds parax-specific TSDoc format requirements and content bans that are in-scope only for THIS plugin project — they are not coding-standards rules for the user's project. No contradiction; no duplicate rule phrasing that could diverge.

### 2c. Other rule overlap scan

| checklist.md rule | CLAUDE.md equivalent | Conflict? |
|-------------------|---------------------|-----------|
| Rule 1: Build what was specified | — (CLAUDE.md is repo config, not build rules) | No overlap |
| Rule 2: Plan before writing | — | No overlap |
| Rule 3: One responsibility per unit | — | No overlap |
| Rule 4: Error handling | — | No overlap |
| Rule 5: DRY | — | No overlap |
| Rule 6: Routine hygiene | — | No overlap |
| Rule 7: Tests verify real behavior | — | No overlap |
| Rule 8: Follow planned file structure | `"File layout, fixed order..."` | **DIFFERENT SCOPE** — CLAUDE.md dictates parax's own file structure (imports→types→consts→functions); checklist.md tells user code to follow the plan's structure. Different subjects, no conflict. |
| Rule 9: Verification before completion | — | No overlap |

**Overall: No conflicts or redundant rules detected.** The CLAUDE.md governs this plugin's own codebase conventions. The coding-standards skill provides a universal floor for the user's project. They occupy orthogonal regulatory space.

---

## 3. Ghost command: `按 scope 和 stats 选择清单`

### The problem

`implement/SKILL.md:348` reads:

```
按 scope 和 stats 选择清单(见下方规则) <slug> --from-files <file>...
```

This is formatted as a script invocation — it takes `<slug>`, accepts `--from-files`, and implies structured output (a LOAD/SKIP table). But:

1. **No script exists.** There is no `bin/parax-select-checklists.ts` or equivalent. `grep -rn "选择清单"` across all `.ts` and `.sh` returns zero executable matches. The only match is the prose text itself.

2. **"见下方规则" is a dead pointer.** In `implement/SKILL.md`, the text "见下方规则" (see rules below) suggests selection rules exist further down in the same document. They do NOT. The fallback text immediately follows: "Selector unavailable or no file list → read ALL domain checklists."

3. **The actual rules live elsewhere.** The selection algorithm (6 rules: Always→testing/maintainability, Code change→correctness/engineering, Scope hit→security/performance/data-migration, Gate skip, Undetermined→all, User override) exists ONLY in `genReviewParallelChecklists()`. This generator injects into **review/SKILL.md** via the `REVIEW_PARALLEL_CHECKLISTS` RESOLVER. It is NOT injected into implement/SKILL.md.

### Operational reality for the LLM

When implement runs and reaches line 348, the LLM faces:

- A command that looks like a script call but is not executable
- A "见下方规则" pointer to rules that are not in this document
- The only actionable instruction: the fallback

**In practice, the LLM will ALWAYS fall back to "read ALL domain checklists"** because:
- No script exists to compute a selective LOAD/SKIP table
- The selection rules are not present in implement's own document
- The only unambiguous instruction is the fallback path

**Consequence:** The `--from-files` flag and the whole selective-load path are dead prose in implement. The design intent (scope-aware selective loading) is implemented only for review (via the injected generator rules), but implement hardcodes the fallback as its only real path.

### The review side works

`review/SKILL.md` (via `REVIEW_PARALLEL_CHECKLISTS` resolver) has the full selection rules INLINE. The LLM reads the 6 rules directly from the review document itself, computes the LOAD/SKIP table by reading `{branch}-reviews.jsonl` for hit-rate stats, and applies them. No external script needed — the prose rules are sufficient because the inputs (file list from diff, hit rates from jsonl) are determinable.

### Verdict

- **For review**: `按 scope 和 stats 选择清单` is actionable as PROSE rules. The LLM reads the inline 6 rules + jsonl stats + diff file list, and decides LOAD/SKIP. This works without a script.
- **For implement**: `按 scope 和 stats 选择清单` is a GHOST. The selection rules are absent from the document. The LLM cannot compute scope/stats because it has no inline rules to apply. The only real path is the fallback: LOAD ALL domain checklists every time.

### What to fix

Option A: Inject the same selection rules into implement/SKILL.md (add a RESOLVER or duplicate the prose).
Option B: Accept the simpler path — implement always LOADs all domain checklists. Remove the ghost command and "see rules below" pointer from implement/SKILL.md. The cost (reading ~8 small .md files) is negligible compared to the cost of writing code. State plainly: "implement reads ALL domain checklists — the selection logic (which is diff-aware) only makes sense at review-time when the diff exists."

---

## Summary

| Axis | Finding |
|------|---------|
| Phantom references | **0** — no file under `references/` is requested that doesn't exist |
| Orphan files | **0** — every `.md` under `references/` is reachable from at least one consumer |
| CLAUDE.md vs checklist.md conflicts | **0** — rules occupy orthogonal scopes; checklist.md is a universal floor, CLAUDE.md is parax-specific config |
| Ghost command (implement) | **1 BLOCKER** — `按 scope 和 stats 选择清单` is dead prose in implement; the selection rules it points to don't exist in that document; the only real path is the fallback (LOAD ALL) |
| Ghost command (review) | OK — same rules are inline in review via generator injection; actionable as prose |
