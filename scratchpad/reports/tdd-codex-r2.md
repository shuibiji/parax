# TDD Skill Adversarial Audit (R2)

**Date:** 2026-06-28
**Auditor:** Claude (Opus 4.8) -- codex exec unavailable (auth expired: `refresh_token_reused`), all findings are manual analysis
**Scope:** `skills/tdd/SKILL.md` + `skills/tdd/SKILL.md.tmpl` + `skills/tdd/testing-anti-patterns.md` + `skills/implement/SKILL.md.tmpl` (tdd-referencing sections)

## Executive Summary

| Severity | Count |
|----------|-------|
| blocker  | 1     |
| major    | 4     |
| minor    | 6     |

---

## BLOCKER

### B1. No-test-framework deadlock -- circular dependency with no bootstrap path

**Files:**
- `skills/tdd/SKILL.md:65-69` (Test Command section)
- `skills/implement/SKILL.md.tmpl:189-190` (implement's dependency on /tdd)

**Evidence:**

tdd SKILL.md:65-69:
```
Read the project build config (package.json / pyproject.toml / Cargo.toml
/ go.mod / pom.xml / build.gradle) to determine the actual test command.
Uncertain → ask. Never guess.
```

implement SKILL.md.tmpl:189-190:
```
Run the requirement's verify commands before each commit (the test command
comes from the project's build config — /tdd reads it, never guesses).
```

**The deadlock chain:**
1. A project has no test framework installed (no jest/vitest/pytest/go test/cargo test)
2. /tdd reads build config → finds no test command
3. /tdd says "ask user" → user says "I don't have a test framework"
4. /tdd has NO branch for this case -- no guidance on bootstrapping a test framework, choosing one, or initializing one
5. implement hard-depends on /tdd returning a test command for verify-before-commit
6. implement also cannot code without /tdd ("invoke /tdd for the RED→GREEN→REFACTOR discipline")
7. Result: stranded -- can't write code (no TDD) and can't TDD (no test framework) with no bootstrap path

**Suggestion:** Add a "No Test Framework" section to /tdd with:
- Detection: "no test command found in build config AND no test directory exists"
- Bootstrap path: install the idiomatic test framework for the detected language
- Fallback: if the user declines, implement must also have a non-TDD path (currently disallowed)

---

## MAJOR

### M1. `allowed-tools` lacks Write/Edit -- breaks standalone TDD invocation

**File:** `skills/tdd/SKILL.md:9-11`

**Evidence:**
```yaml
allowed-tools:
  - Bash
  - Read
```

The TDD RED-GREEN-REFACTOR cycle requires:
- RED: writing a test file (Write)
- GREEN: writing production code (Write/Edit)
- REFACTOR: editing both test and production code (Edit)

With only Bash + Read, a standalone `/tdd` invocation CANNOT complete the cycle. The skill's own description says "used standalone in any code-writing context" (line 7), but standalone invocation would restrict the LLM to exactly the declared tool set.

**Mitigation in practice:** implement reads /tdd as a discipline document and executes TDD using implement's own tools (Write, Edit). This works for the integrated flow but does not fix the standalone path.

**Suggestion:** Either:
- Add Write + Edit to /tdd's allowed-tools (preferred -- TDD is inherently code-writing)
- Or remove "standalone" from the description and explicitly state "/tdd must be loaded by a parent skill that has Write/Edit"

### M2. Double-loop (acceptance → inner TDD) defined in implement, absent from /tdd

**Files:**
- `skills/implement/SKILL.md.tmpl:167-173` (defines double loop)
- `skills/tdd/SKILL.md` (entire file -- no double-loop concept)

**Evidence:**

implement SKILL.md.tmpl:167-173:
```
- case.md present — the BDD examples drive; invoke /tdd for the
  RED→GREEN→REFACTOR discipline. Per scenario, judge its level...
  - acceptance-level → double loop: translate the scenario's Given/When/Then
    into an acceptance test (RED), then run the inner /tdd loop
    (RED→GREEN→REFACTOR) to drive out the units until the acceptance test is green.
```

/tdd only describes a single RED→GREEN→REFACTOR cycle. The concept of an outer acceptance test that gates an inner unit-test loop does not appear anywhere in tdd/SKILL.md. When implement says "invoke /tdd for the RED→GREEN→REFACTOR discipline," /tdd has no awareness it's operating inside an outer acceptance test.

**Suggestion:** Either:
- Add "TDD with Acceptance Tests" section to /tdd defining the double loop
- Or move the double-loop definition into implement's domain (it arguably belongs there)

### M3. Triangulation rule in implement missing from /tdd

**Files:**
- `skills/implement/SKILL.md.tmpl:175-176`
- `skills/tdd/SKILL.md` (no mention of triangulation)

**Evidence:**

implement SKILL.md.tmpl:175-176:
```
- no case.md — classic single-loop /tdd (RED→GREEN→REFACTOR) with
  triangulation (generalise only on the 2nd example)
```

"Triangulation" is a specific TDD technique where you write a second test with different data to force generalization, rather than hardcoding the return value from the first test. This rule ("generalise only on the 2nd example") is critical for proper TDD but exists ONLY in implement, not in /tdd. An LLM following /tdd standalone could pass the first test by hardcoding the expected value and never write a general implementation.

**Suggestion:** Add a "Triangulation" subsection to /tdd's RED-GREEN-REFACTOR section: "The first test may pass with a hardcoded return. Write a second test with different data to force real implementation. Never generalise on the first example alone."

### M4. Test command discovery -- failure branches unhandled

**File:** `skills/tdd/SKILL.md:65-69`

**Evidence:**
```
Read the project build config (package.json / pyproject.toml /
Cargo.toml / go.mod / pom.xml / build.gradle) to determine the
actual test command. Uncertain → ask. Never guess.
```

Unhandled failure modes:
1. **Config file missing or unparseable** -- no fallback, no error message template
2. **Multiple test commands found** (e.g. `package.json` has both `test` and `test:e2e` scripts) -- no disambiguation strategy
3. **Config format ambiguity** (e.g. `Makefile` with test target + `package.json` with test script) -- no priority rule
4. **User is also uncertain** -- "Uncertain → ask" but no guidance for what the LLM should do if the user says "I don't know"

**Suggestion:** Add explicit branches:
- Config missing: "No build config found at [paths]. Is there a test command I should use?"
- Multiple commands: list candidates, ask user to pick
- User uncertain: offer to run `npx vitest --version` / `pytest --version` style probes to discover what's installed

---

## MINOR

### m1. DOT graph is LLM-noise, not actionable

**File:** `skills/tdd/SKILL.md:73-93`

21 lines of DOT graph that an LLM processes as ASCII text, not a visual diagram. The same structural information (RED → verify → GREEN → verify → REFACTOR → repeat) is already conveyed in the section headers below it. The DOT graph adds ~500 tokens of context cost with zero additional semantic value for an LLM reader.

**Suggestion:** Remove the DOT graph. The section hierarchy already encodes the flow.

### m2. Triple coverage of anti-rationalization content

**File:** `skills/tdd/SKILL.md:230-312`

Three sections cover the same territory:
- "Why Order Matters" (lines 230-278, ~48 lines): persuasive prose defending test-first order
- "Common Rationalizations" (lines 280-294, ~12 lines): table of excuse vs reality
- "Red Flags" (lines 296-312, ~15 lines): bullet list of rationalization signals

Each section addresses the same core problem (user/LLM rationalizing skipping TDD) with largely overlapping content. The "Why Order Matters" section is particularly verbose -- it reads as persuasive prose aimed at a skeptical human developer, not as actionable instruction for an LLM.

**Suggestion:** Merge into a single "Anti-Rationalization" section with the table (most information-dense format) and keep the Red Flags as a quick-reference checklist. Cut the prose section.

### m3. Underspecified error recovery instructions

**File:** `skills/tdd/SKILL.md:152, 205, 207`

Evidence:
- Line 152: `Test errors? Fix error, re-run until it fails correctly.` -- "Fix error" with zero diagnostic guidance
- Line 205: `Test fails? Fix code, not test.` -- "Fix code" but which code? How to diagnose?
- Line 207: `Other tests fail? Fix now.` -- "Fix now" with no triage steps

These are the most critical branch points in the TDD cycle (the LLM has hit a failure) but offer the least guidance. Compare with the anti-patterns file which has detailed gate functions with step-by-step diagnostic questions.

**Suggestion:** Add concrete triage steps for each failure mode, matching the gate-function pattern from testing-anti-patterns.md. Example for line 205: "Test fails? 1) Read the failure output. 2) Is the failure in your new code or existing code? 3) If new code -- the test expectation may be wrong or the implementation is incomplete. Compare against the test's expected behavior. 4) If existing code -- your change broke something. Read the failing test to understand what contract you violated."

### m4. `npm test` in every example contradicts "never assume the runner"

**File:** `skills/tdd/SKILL.md:67-69 vs 142, 197, 327-329, 343-345`

The Test Command section (line 67-69) explicitly says "never assume the runner" and to read build config. But every concrete example in the file uses `npm test path/to/test.test.ts`:
- Line 142: `npm test path/to/test.test.ts`
- Line 197: `npm test path/to/test.test.ts`
- Lines 327-329: `$ npm test` (in bug fix example)
- Lines 343-345: `$ npm test` (in bug fix example)

An LLM following examples literally will cargo-cult `npm test` into non-npm projects (Python, Go, Rust, Java). The examples undermine the stated rule.

**Suggestion:** Replace example commands with `[test-runner] path/to/test` and add a comment: `# e.g. npm test, pytest, cargo test, go test ./...`

### m5. "No exceptions without human partner" contradicts "standalone" use case

**File:** `skills/tdd/SKILL.md:395`

Evidence:
```
No exceptions without your human partner's permission.
```

The skill description (line 7) says "used standalone in any code-writing context." But the Final Rule says no exceptions without human permission. In standalone mode, there IS no human partner to ask. This creates a hard lock: the LLM cannot make any exception, and cannot get permission because no human is present.

**Suggestion:** Add: "In standalone mode, treat exceptions as STOP -- do not skip TDD without explicit user instruction."

### m6. `@` reference syntax undefined

**File:** `skills/tdd/SKILL.md:383`

Evidence:
```
read @testing-anti-patterns.md to avoid common pitfalls
```

The `@` prefix is used without definition. It appears to mean "sibling file in the same skill directory" (testing-anti-patterns.md is indeed in `skills/tdd/`), but this convention is never documented. Contrast with `checklist.md:19` which uses `@../tdd/testing-anti-patterns.md` -- a relative path from a different directory. The mechanism is consistent (relative to the current file) but the `@` syntax itself is never explained.

**Suggestion:** Define the `@` convention in the skill preamble or CLAUDE.md: "`@<path>` resolves relative to the current skill's directory."

---

## Cross-cutting observations

### Implement↔tdd contract surface

The contract between implement and /tdd is currently implicit and asymmetric:
- implement KNOWS about /tdd internals (double loop, triangulation, test command discovery)
- /tdd knows NOTHING about implement (no awareness of plan.md, case.md, BDD scenarios, review gate)

This asymmetry means implement carries all the integration logic, which is fine structurally -- the caller knows the callee. But it means /tdd cannot validate that it's being called correctly. A standalone /tdd invocation will silently skip BDD-driven acceptance testing, triangulation, and all the implement-specific rules.

### Skill file redundancy

`skills/tdd/SKILL.md` and `skills/tdd/SKILL.md.tmpl` are byte-for-byte identical (both 10,922 bytes). The .tmpl file exists but uses no template variables. This is not a bug but raises the question: if the skill has no placeholders, why have a template? The answer may be generator convention, but it's worth noting that any change must be made in both files to avoid divergence.

---

## Methodology note

codex exec was unavailable for this audit (auth token expired -- `refresh_token_reused` error). All findings are manual adversarial analysis: each claim cites file:line evidence, traced through the call chain from implement→tdd→testing-anti-patterns. Severity assignments follow the standard: **blocker** = deadlock/crash/cannot-complete, **major** = broken contract/missing branch, **minor** = quality/clarity/risk.
