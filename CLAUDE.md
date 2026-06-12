# CLAUDE.md

This file is for Claude Code working inside the `strictest-father` repository.

## Project

strictest-father: a PRD-driven, gated, traceable Claude Code skills plugin.
A clean rebuild of `../tailor`'s business logic following best practices.

**Scope (honest):** SF is **primarily for code work** — the full pipeline
(plan→autoplan→scenarios→implement→review→reflect) assumes a git repo, TDD,
and test-based traceability. **Non-code work (papers/docs/copy) now flows through
the whole pipeline too**, branched on the header `track` (code|non-code, derived
from `sf-code-detect`): non-code skips the test cycle and scenarios, and traces
each SC to a deliverable section instead of a test. That non-code path is
**LLM-judged, not test-enforced** — it is deliberately weaker than the code path,
so do not claim the same rigor for it.

**Language rule:** code & output in English; comments in Chinese, detailed.

**Code style (TS):**
- Comments use TSDoc (`/** */`): one-line purpose; `@param`/`@returns` where they add
  value; note side effects. Inline comments explain *why*, never restate code. Skip
  comments on trivial code.
- Comments must NOT contain: external-project references ("对标 gstack/tailor"),
  history/fix/review traces ("修复/review/已退役/codex 回弹/原方案"), or spec IDs
  (`SC-N`/`CN-N`/`GAP`/`Phase N`/`I数字`). Those belong in git and the design doc.
- All control statements use braces (`curly: all`, enforced by ESLint).
- Functions ordered top-down: types → module consts → high-level fn → its helpers →
  `main()` last. `bin/sf-phase-gate.ts` is the reference file.

> Skill routing is NOT defined here. It is installed by tailor into the global
> `~/.claude/CLAUDE.md` (single source of truth). Do not duplicate it per-repo.

---

## Dev tooling: tailor (must be installed globally)

This repository is **developed with** the tailor skills. Before any work, verify
tailor is installed:

```bash
test -d ~/.claude/skills/tailor-plan && echo "TAILOR_OK" || echo "TAILOR_MISSING"
```

If TAILOR_MISSING: stop. Ask the user to install tailor first, then re-run.

---

## Methodology (read by tailor gates; reconfigurable via /tailor-plan)
- CaseMethod: BDD
- DevMethod: TDD
- Explain: normal

---

## Karpathy Inspired

Behavioral guidelines to reduce common LLM coding mistakes. Merge with project-specific instructions as needed.

**Tradeoff:** These guidelines bias toward caution over speed. For trivial tasks, use judgment.

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:
- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:
- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

## 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:
```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

---

**These guidelines are working if:** fewer unnecessary changes in diffs, fewer rewrites due to overcomplication, and clarifying questions come before implementation rather than after mistakes.

---
