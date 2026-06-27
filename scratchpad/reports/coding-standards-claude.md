# coding-standards — adversarial review (Claude)

**Scope**: `skills/coding-standards/` (SKILL.md.tmpl + references/*.md) and the two consumers (`skills/implement/`, `skills/review/`) that reference it.
**Date**: 2026-06-28
**Brief**: team-lead message (no on-disk brief files found).

---

## Finding 1: Chinese phantom command — checklist selector script deleted

**Severity**: CRITICAL
**Confidence**: 10 (confirmed across 4 files; script absent from repo)
**Category**: correctness / maintainability
**Files**: `skills/coding-standards/SKILL.md.tmpl:52`, `skills/coding-standards/SKILL.md:52`, `skills/implement/SKILL.md.tmpl:157`, `skills/implement/SKILL.md:348`

### Evidence

**Coding-standards template** (`skills/coding-standards/SKILL.md.tmpl:51-55`):
```
The write-time/review-time selection is mechanical, not guesswork:
`按 scope 和 stats 选择清单(见下方规则)` decides which domain
checklists are in scope from the files a change touches (the reviewer feeds it the
diff; the implementer feeds it the plan's file list). The roster it reads IS this
`references/` directory.
```

**Implement template** (`skills/implement/SKILL.md.tmpl:157` — inside Step 2.3 Build):
```
`按 scope 和 stats 选择清单(见下方规则) <slug> --from-files <file>...`.
```

Both compiled outputs (SKILL.md, implement/SKILL.md) carry identical text — the template-to-compiled pipeline faithfully reproduces the phantom command.

### What's wrong

1. **The command `按 scope 和 stats 选择清单` doesn't exist.** There is no script, no bin/ entry, no generator producing it. The only checklist-related generator is `genReviewParallelChecklists` — which generates *review's* selection section, not coding-standards' or implement's.

2. **The "(见下方规则)" (see rules below) is false.** In `coding-standards/SKILL.md`, the section following line 55 is `## Standalone use` — a one-paragraph usage note, not selection rules. The reference file table (lines 40-49) lists per-file applicability but not a selection algorithm. In `implement/SKILL.md`, no selection rules follow the phantom command at all.

3. **The prose claims "mechanical, not guesswork"** but with no script and no rules, the LLM has nothing mechanical to follow. It must guess.

4. **Chinese output text violates the language rule.** `CLAUDE.md` says "code & output in English; comments in Chinese." This Chinese text is in the output/instruction body, not a comment.

### Comparison: review's approach

`scripts/generators/gen-review-parallel-checklists.ts` generates review's `### 2.3 Quality checklists` section with a clean rules-based approach:

```markdown
#### Selection (rules, no script)

1. **Always**: testing, maintainability
2. **Code change**: correctness, engineering
3. **Scope hit**: security (auth/backend), performance (backend/frontend), data-migration (db)
4. **Gate skip**: if a checklist has 0 findings in 10+ dispatches, skip it.
   EXCEPTION: security and data-migration are insurance — never gate them.
5. **Undetermined scope → LOAD all** (rather miss a checklist than miss a bug)
6. User can override: `--<name>` force-on, `--no-<name>` force-off, `--all-checklists` force-all
```

This is confirmed in the generator source at `scripts/generators/gen-review-parallel-checklists.ts:11-18`.

### Recommended fix

Replace the phantom command in BOTH `coding-standards/SKILL.md.tmpl` AND `implement/SKILL.md.tmpl` with prose rules, following review's established pattern (决定2: 照抄 gstack → review already did this).

**For `skills/coding-standards/SKILL.md.tmpl:51-55`** — replace with deterministic rules that work for both write-time (implement) and review-time consumers. The rules differ slightly because implement loads at write-time (from plan file list) while review loads at review-time (from diff):

```markdown
The write-time/review-time selection is deterministic, not guesswork:

| Rule | Domain checklist | LOAD when |
|------|-----------------|-----------|
| Always | testing, maintainability | every change |
| Code change | correctness, engineering | any code file touched |
| Scope hit | security | touches auth/backend |
| Scope hit | performance | touches backend/frontend |
| Scope hit | data-migration | touches database |

- Gate skip: if a checklist has 0 findings in 10+ dispatches, skip it.
  EXCEPTION: security and data-migration are insurance — never gate them.
- Undetermined scope → LOAD all 7 domain checklists (safer to over-read than miss a rule).
- Selector unavailable → LOAD all as safe default (say so).
```

The roster of files IS this `references/` directory.

**For `skills/implement/SKILL.md.tmpl:157`** (inside Step 2.3 Build) — replace the phantom command invocation with a reference to the rules in coding-standards, plus the safe-default path:

```markdown
2. **Domain rules (what this plan touches):** determine which domain checklists
   apply using the selection rules in
   `${CLAUDE_PLUGIN_ROOT}/skills/coding-standards/SKILL.md` (## The reference files).
   Feed the plan's file list (from `## Implementation Tasks` Files fields +
   `## Narrowest Wedge`) against those rules. No file list or cannot determine →
   read ALL domain checklists (correctness, engineering, maintainability, testing,
   security, performance, data-migration) as safe default — better to over-read
   than miss a security/migration rule — and say so.
```

Note: the original text says `Read each coding-standards/references/<name>.md` — missing the `${CLAUDE_PLUGIN_ROOT}/skills/` prefix. Review uses the correct full path at `review/SKILL.md:431`. Fix this to match.

---

## Finding 2: review's audit checklist still references `checklist-select`

**Severity**: INFORMATIONAL
**Confidence**: 7
**File**: `skills/review/SKILL.md:387`

### Evidence

The audit checklist box at line 387:
```
- [ ] 2.3 Quality checklists: ran checklist-select, then read & walked every LOADed checklist (cite file:line)
```

"checklist-select" reads like a command name but no such script exists. The substantive section `### 2.3 Quality checklists` (lines 411-481) uses rules-based selection ("Selection (rules, no script)") — so the box text is stale wording, not a functional bug.

### Recommendation

Change to: `- [ ] 2.3 Quality checklists: applied selection rules, then read & walked every LOADed checklist (cite file:line)`

Or just `- [ ] 2.3 Quality checklists: read & walked every LOADed checklist per rules below (cite file:line)`

---

## Finding 3: References/ file roster is consistent — no orphans, no missing files

**Severity**: NONE (informational confirmation)
**Confidence**: 10

### Evidence

**Table** (`skills/coding-standards/SKILL.md.tmpl:40-49`) lists 8 files:

| # | File | On disk? | Size | Last modified |
|---|------|----------|------|---------------|
| 1 | `references/checklist.md` | yes | 8600 B | Jun 28 00:27 |
| 2 | `references/correctness.md` | yes | 938 B | Jun 26 18:36 |
| 3 | `references/engineering.md` | yes | 1115 B | Jun 26 18:36 |
| 4 | `references/maintainability.md` | yes | 1554 B | Jun 26 18:36 |
| 5 | `references/testing.md` | yes | 1050 B | Jun 28 00:27 |
| 6 | `references/security.md` | yes | 2937 B | Jun 26 18:36 |
| 7 | `references/performance.md` | yes | 866 B | Jun 26 18:36 |
| 8 | `references/data-migration.md` | yes | 3292 B | Jun 26 18:36 |

**Filesystem** (`skills/coding-standards/references/`): exactly these 8 `.md` files + no others.

Zero orphans, zero missing entries. All files have non-trivial content (none are empty stubs).

### Consumers reference the correct directory

- **review** (`skills/review/SKILL.md:431`): `${CLAUDE_PLUGIN_ROOT}/skills/coding-standards/references/<name>.md` -- correct, full path.
- **implement** (`skills/implement/SKILL.md.tmpl:157`): `coding-standards/references/<name>.md` -- missing `${CLAUDE_PLUGIN_ROOT}/skills/` prefix. This is a minor path resolution risk (depends on CWD). Review gets it right; implement should match.

---

## Finding 4: SKILL.md and SKILL.md.tmpl are byte-for-byte identical

**Severity**: INFORMATIONAL
**Confidence**: 10

`diff skills/coding-standards/SKILL.md skills/coding-standards/SKILL.md.tmpl` returns empty -- the compiled output is identical to the template. This means the template has no injected sections (no `{{PREAMBLE}}`, no `{{VOICE}}`, etc.) beyond the frontmatter. The build pipeline faithfully copies the Chinese phantom command into the compiled output unchanged.

This is different from `implement/SKILL.md` which differs significantly from `implement/SKILL.md.tmpl` (has injected PREAMBLE/Voice/Pipeline/Routing sections).

---

## Finding 5: `implement/SKILL.md.tmpl` has the phantom command at line 157, not 348

**Severity**: (same as Finding 1 -- this is the implement copy of the same bug)
**Confidence**: 10

The task brief mentioned "implement:348" but in the current on-disk file, the Chinese phantom command is at line 157 of `implement/SKILL.md.tmpl` and line 348 of the compiled `implement/SKILL.md`. The line number discrepancy is because the compiled output has injected sections (PREAMBLE, Voice, Pipeline, etc.) that shift the body content down by ~190 lines. The fix must target the template (line 157), not the compiled output.

---

## Summary

| # | Finding | Severity | Files to fix |
|---|---------|----------|-------------|
| 1 | Phantom checklist-selector command + Chinese text | CRITICAL | `skills/coding-standards/SKILL.md.tmpl:51-55`, `skills/implement/SKILL.md.tmpl:157` |
| 2 | `checklist-select` stale reference in review audit box | INFORMATIONAL | `skills/review/SKILL.md:387` (or its generator) |
| 3 | References roster consistent -- confirmed | NONE | -- |
| 4 | SKILL.md == SKILL.md.tmpl (identity confirmed) | INFORMATIONAL | -- |
| 5 | Line number correction: implement template line 157, not 348 | INFORMATIONAL | -- |

### Decisions required

1. **决定2 (照抄 gstack)**: Replace phantom command with prose rules. Review already did this in `gen-review-parallel-checklists.ts`. The same 6 rules can be adapted for coding-standards (write-time + review-time) and implement (write-time only, with fallback to LOAD-all).

2. **决定3 (中文翻英)**: The Chinese text `按 scope 和 stats 选择清单(见下方规则)` must become English. All three locations:
   - `skills/coding-standards/SKILL.md.tmpl:52`
   - `skills/implement/SKILL.md.tmpl:157`
   (The compiled `.md` files are build outputs -- fixing templates suffices.)

### Not found (negative findings)

- **No orphan checklist files**: All 8 files in `references/` are accounted for in the table.
- **No missing reference files**: All 8 files listed in the table exist on disk with real content.
- **No incorrect references from review**: Review correctly points to `${CLAUDE_PLUGIN_ROOT}/skills/coding-standards/references/<name>.md`.
- **No uncommitted drift**: `git status` is clean at review start.
