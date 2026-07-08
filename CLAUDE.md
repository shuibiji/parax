# CLAUDE.md

This file is for Claude Code working inside the `parax` repository.

## Project

parax: a PRD-driven, traceable Claude Code skills plugin with a
fixed-phase pipeline and soft gates (artifact-consuming, user-approved — no hard blocker).

**Scope (honest):** parax runs the full pipeline (plan→autoplan→plan-case→implement→review)
for every plan. The branch's plan is the pipeline switch: without one, implement
and review run standalone (build/audit only — nothing closes), and plan-case does not
generate. Each review (plan-review, plan-arch-review) always runs and adapts its
methodology to the work. Reviews directly edit plan.md with user confirmation for
each finding, and append a single `## PARAX REVIEW REPORT` section at the end of plan.md
(delete-old-write-new). The pipeline assumes a git repo. Reviews are LLM-driven,
following gstack's pattern. No `track` header — each skill detects its own scope.

**Language rule:** code & output in English; comments in Chinese, detailed.

**Code style (TS):**
- Comments use TSDoc (`/** */`): one-line purpose; `@param`/`@returns` where they add
  value; note side effects. Inline comments explain *why*, never restate code. Skip
  comments on trivial code.
- Comments must NOT contain: external-project references ("对标 gstack"),
  history/fix/review traces ("修复/review/已退役/codex 回弹/原方案"), or spec IDs
  (`SC-N`/`CN-N`/`GAP`/`Phase N`/`I数字`). Those belong in git and the design doc.
- All control statements use braces (`curly: all`, enforced by ESLint).
- Injected content is single-source: once text is extracted into a `{{TOKEN}}`,
  every consumer skill goes through that token. Per-skill differences live as
  variants inside the ONE generator (branch on `skillName` — see
  gen-anti-shortcut.ts / gen-outside-voice.ts). Templates must NOT hand-write
  copies of extracted content. Test: changing the text must mean editing
  exactly one file.
- `@fileoverview` fixed format: line 1 = name + one-phrase role (a title, not a
  sentence of prose); blank line; body = the problem this file solves, in plain
  words — no defensive or changelog tone, no arguing the code is correct. For
  injected-text generators, end with a `消费方:` list — one line per consumer
  skill, stating whether it goes through this file, and why exceptions are
  exceptions. Prose-style consumer descriptions are not acceptable.
- File layout, fixed order: `@fileoverview` → imports → types → module consts →
  functions → `dispatch` → `main()` last. ALL types and consts come before ANY
  function (machine-enforced by `skill-check.ts` "declaration order"). Within the
  function block, public/exported first, then helpers, in call order. Exception: a
  type derived from a const (`type T = typeof C[number]`) stays paired with that
  const. Declaration order is machine-enforced by `scripts/skill-check.ts`.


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
