# TDD Skill — Adversarial Challenge Report

**Reviewer:** adversarial-challenge agent
**Date:** 2026-06-28
**Subject:** `skills/tdd/SKILL.md` (v1.0.0) + integration with `skills/implement/SKILL.md` (v2.0.0)

---

## Executive Summary

The tdd skill is a well-written, opinionated TDD manifesto. Its prose is internally
consistent and its RED->GREEN->REFACTOR cycle is correctly described for projects that
already have a test framework. **Three structural issues emerge when it is deployed in
its actual environment — a pure-prose plugin repo with no test infrastructure:**

| Challenge | Severity | Verdict |
|-----------|----------|---------|
| 1. Test command detection in a test-less project | **HIGH** | Deadlock path: no test command in build config -> "uncertain -> ask" -> implement stalls |
| 2. Dual TDD descriptions (implement vs tdd) | **MEDIUM** | Extension, not contradiction; but `triangulation` is undocumented in tdd |
| 3. RED->GREEN->REFACTOR executable without a test framework | **HIGH** | Prose promises a mechanical cycle that has no runner to execute against |

---

## Challenge 1: Test Command Detection — What Happens When There Are No Tests?

### Evidence

**package.json** (the only build config in this project):
```json
"scripts": {
    "typecheck": "tsc --noEmit",
    "lint": "eslint .",
    "check": "bun scripts/skill-check.ts"
}
```

No `test` script. No other build config files exist (no Makefile, pyproject.toml,
Cargo.toml, go.mod, pom.xml, build.gradle).

Zero test files exist in the project (`find -name "*.test.*" -o -name "*.spec.*"`
returns nothing).

### What tdd skill says

> "Read the project build config (package.json / pyproject.toml / Cargo.toml /
> go.mod / pom.xml / build.gradle) to determine the actual test command.
> Uncertain -> ask. Never guess." (tdd SKILL.md:67-69)

> "Examples below show `npm test`, but never assume the runner."

### What implement skill says

> "Run the requirement's verify commands before each commit (the test command comes
> from the project's build config -- /tdd reads it, never guesses)."
> (implement SKILL.md:380-381)

### What happens at runtime

```
implement invokes /tdd
  -> tdd reads package.json
  -> finds typecheck, lint, check -- none is a test command
  -> tdd is "uncertain"
  -> per its own rules: "ask, never guess"
  -> AskUserQuestion: "I don't see a test command in your build config.
     What test command should I use?"
  -> implement waits for answer
```

The tdd skill has **no degradation path** for the "no test command exists" case. It
has two branches: (a) found it -> use it, (b) uncertain -> ask. There is no branch
(c) "no test framework exists, here is what to do instead."

### What the LLM might actually do (inferred, not confirmed)

The LLM could:
- (a) Ask the user -> **deadlock** until user answers; breaks unattended pipeline flow
- (b) Treat `bun scripts/skill-check.ts` as a test command -> wrong; it checks skill
  metadata, not code behavior
- (c) Invent `bun test` or `npx jest` -> violates "never guess"
- (d) Use `bun scripts/e2e-walk.ts` -> wrong; that is an e2e walker for skill
  verification, not a unit test runner

Paths (b), (c), (d) all violate the tdd skill's own "never guess" rule. Path (a) is
correct per the rules but deadlocks implement.

### implement's own acknowledgment of the gap

implement line 316 (Step 2.2, progress detection):
> "parax's case are prose Gherkin with no runner, so nothing mechanically links a
> scenario to a test -- read and judge, then confirm."

This is the ONLY place either skill acknowledges the no-runner reality. But it only
applies to progress detection (matching scenarios to existing tests), not to the TDD
cycle itself. The build step (2.3) still delegates test command discovery to /tdd
with no fallback.

### Verdict: HIGH severity

The tdd skill's test-command detection is a **hard dependency on a test runner
existing**. When none exists, the skill's only correct behavior (ask the user) blocks
the pipeline. The implement skill delegates to tdd without a fallback, creating a
single point of deadlock.

---

## Challenge 2: Dual TDD Descriptions — Contradiction or Extension?

### What implement says about TDD

implement SKILL.md lines 356-367 (built) / tmpl lines 166-176:

> "**case.md present** -- the BDD examples drive; invoke **/tdd** for the
> RED->GREEN->REFACTOR discipline. Per scenario, judge its level (contract vs
> acceptance) using /bdd's abstraction rules:
> - **acceptance-level** (user-facing behaviour) -> double loop: translate the
>   scenario's Given/When/Then into an acceptance test (RED), then run the inner
>   /tdd loop (RED->GREEN->REFACTOR) to drive out the units until the acceptance
>   test is green.
> - **contract-level** (a pure function / parser / gate) -> single loop: translate
>   the scenario directly into a plain unit test, then /tdd.
>
> **no case.md** -- classic single-loop /tdd (RED->GREEN->REFACTOR) with
> triangulation (generalise only on the 2nd example)"

### What tdd skill says

The tdd skill describes exactly ONE loop: RED->Verify RED->GREEN->Verify
GREEN->REFACTOR->Repeat. It mentions nothing about:

| Concept | In implement? | In tdd? |
|---------|:-----------:|:------:|
| Double loop (acceptance test outer, unit test inner) | Yes | No |
| Acceptance-level vs contract-level scenarios | Yes | No |
| Triangulation (generalise only on the 2nd example) | Yes | No |
| BDD/Gherkin scenario translation | Yes | No |
| Scenario-to-test mapping | Yes | No |

### Analysis: Extension, Not Contradiction

implement positions itself as the orchestrator and /tdd as the inner discipline.
The double loop is implement's architecture -- it writes the outer acceptance test,
then calls /tdd for each inner unit. The tdd skill correctly describes what happens
inside each /tdd invocation (single RED->GREEN->REFACTOR cycle).

**However, there are two friction points:**

#### Friction 1: Triangulation is undocumented in tdd

implement says "triangulation (generalise only on the 2nd example)." The tdd skill
never mentions triangulation. The tdd skill's GREEN phase says "Write simplest code
to pass the test" and "Don't add features, refactor other code, or 'improve' beyond
the test."

An LLM following ONLY the tdd skill's guidance on the first example would:
- Write minimal code that passes the one test
- This code MIGHT already generalize (e.g., a loop instead of hardcoded return)
- tdd skill does not say "don't generalize yet"

An LLM following implement's guidance would:
- Write the most specific code that passes the one test
- Wait for the second example before generalizing

These are subtly different instructions. If the LLM invokes /tdd and reads only tdd's
prose, it gets no triangulation guidance. If it remembers implement's guidance, it
triangulates. The tdd skill is incomplete without triangulation rules.

#### Friction 2: "Other tests still pass" assumption

Both skills assume an existing test suite:

> tdd: "Other tests still pass" (line 202)
> tdd: "Other tests fail? Fix now." (line 207)
> implement: "Don't delete or weaken a test to make the suite green." (line 383)

In a project with zero tests, these checks are vacuously true -- but the prose
doesn't acknowledge this. The LLM would run a non-existent test command and get no
output, satisfying "no other test failures" without actually verifying anything.

### Verdict: MEDIUM severity

The implement skill adds TDD concepts (double loop, triangulation) that the tdd skill
does not document. This is an extension pattern, not a contradiction -- but it means
the tdd skill is an incomplete description of the TDD flow that implement expects.
Triangulation specifically should live in the tdd skill, not only in implement's
inline prose.

---

## Challenge 3: RED->GREEN->REFACTOR in a Pure Prose Plugin -- Is It Executable?

### The tdd skill's mechanical cycle

The tdd skill describes a **mechanical** cycle with specific, verifiable steps:

1. **RED:** Write a failing test in a test framework
   - Example code uses `test()`, `expect()`, `jest.fn()` -- framework-specific APIs
   - Assumes a test file can be created and imported/run by a test runner

2. **Verify RED:** `npm test path/to/test.test.ts`
   - "Confirm: Test fails (not errors)"
   - "Failure message is expected"
   - "Fails because feature missing (not typos)"

3. **GREEN:** Write minimal code to pass
   - Assumes the code can be imported by the test

4. **Verify GREEN:** `npm test path/to/test.test.ts`
   - "Confirm: Test passes"
   - "Other tests still pass"
   - "Output pristine (no errors, warnings)"

### The project's actual state

- **No test framework installed** (no jest, vitest, bun:test, mocha in package.json)
- **No test runner configured** (no test script in package.json)
- **No test directory convention** (no `__tests__/`, `*.test.ts`, `*.spec.ts` files)
- **No assertion library** (no `expect`, `assert` imports anywhere)
- **The only "verify" commands are:** `tsc --noEmit` (typecheck), `eslint .` (lint),
  `bun scripts/skill-check.ts` (skill metadata check)

### What actually happens at each step

#### RED -- Can an LLM write a failing test?

Technically yes -- the LLM can write a test file using any framework's syntax from
training data. But:
- Which framework? No guidance. tdd's examples use jest/vitest-style APIs but the
  skill says "language/framework agnostic"
- Where to put it? No convention exists in this project
- What imports does it need? Unknown -- no existing test to copy from
- The test would use APIs (`expect`, `test`, `describe`) from a framework that is
  NOT installed

The LLM would either: (a) pick a framework from training data, (b) install it first,
or (c) ask the user. The tdd skill gives no guidance for this decision.

#### Verify RED -- Can the LLM run the test and watch it fail?

**No.** There is no test command. The LLM would:
1. Try to run `npm test` -> `npm error Missing script: "test"`
2. Try to guess a command -> violates "never guess"
3. Ask the user -> deadlock

Even if the user provides a command (e.g., `bun test`), bun would error because no
test framework is configured. The LLM would need to install a framework, configure it,
and THEN run the test -- all work that the plan never scoped.

#### GREEN -- Can the LLM write minimal code?

Yes, this step works. Writing code does not require a test runner.

#### Verify GREEN -- Can the LLM run the test and watch it pass?

**No.** Same problem as Verify RED. No test command exists.

### The implement skill's own acknowledgment (and its limits)

implement line 316 acknowledges the no-runner reality:
> "parax's case are prose Gherkin with no runner, so nothing mechanically links a
> scenario to a test"

But this acknowledgment is scoped ONLY to Step 2.2 (progress detection). Step 2.3
(Build) still says:
> "Run the requirement's verify commands before each commit (the test command comes
> from the project's build config -- /tdd reads it, never guesses)."

This is a **self-contradiction within implement**: it knows there is no runner in one
step, then demands a test command in the next step.

### What the verification checklist actually demands

The tdd skill's checklist (lines 352-363):
```
- [ ] Every new function/method has a test
- [ ] Watched each test fail before implementing
- [ ] Each test failed for expected reason (feature missing, not typo)
- [ ] Wrote minimal code to pass each test
- [ ] All tests pass
- [ ] Output pristine (no errors, warnings)
- [ ] Tests use real code (mocks only if unavoidable)
- [ ] Edge cases and errors covered

Can't check all boxes? You skipped TDD. Start over.
```

In a project with no test infrastructure, **every single box is uncheckable** except
"Wrote minimal code to pass each test" (which becomes meaningless without a test to
pass).

The "Can't check all boxes? You skipped TDD. Start over." ultimatum creates an
infinite loop: try TDD -> no test runner -> can't verify -> "you skipped TDD" ->
start over -> no test runner -> ...

### What should happen

For a prose plugin, the TDD discipline needs a different materialization:
- "Test" = the case.md scenario (prose acceptance criterion)
- "RED" = confirm the scenario is NOT yet satisfied by existing code
- "GREEN" = the code satisfies the scenario (verified by review, not a runner)
- "REFACTOR" = clean up while preserving scenario satisfaction

Neither skill describes this prose-native TDD variant. The tdd skill is written as if
a mechanical test framework always exists.

### Verdict: HIGH severity

The tdd skill's RED->GREEN->REFACTOR cycle is mechanically unexecutable in a project
with no test infrastructure. Both skills acknowledge this reality in passing (implement's
progress detection) but neither provides a degradation path. The result is a deadlock:
the skills demand a test command that does not exist, and their only correct escape
hatch ("ask the user") blocks the pipeline.

---

## Cross-Cutting Observations

### O1: "Never guess" is the right rule, but it needs a third branch

The "uncertain -> ask, never guess" rule is correct. But it only has two outcomes:
found it (use it) or uncertain (ask). There is no third outcome: "no test
infrastructure exists" -> fall back to prose-native verification. Without this third
branch, the tdd skill cannot complete in its own project.

### O2: The tdd skill is tested by e2e-walk.ts but e2e-walk does not test the deadlock path

`scripts/e2e-walk.ts` verifies skill structure (sections, tool declarations, etc.).
It does NOT simulate what happens when an LLM reads the skill and executes it against
a project with no tests. The deadlock would only surface at runtime.

### O3: testing-anti-patterns.md assumes a test framework exists

The anti-patterns reference (`skills/tdd/testing-anti-patterns.md`) is internally
consistent but also assumes mocks, test runners, and production/test code separation.
It has the same blind spot: no guidance for prose-native verification.

### O4: The Iron Law is unenforceable without a runner

> "NO PRODUCTION CODE WITHOUT A FAILING TEST FIRST"
> "Write code before the test? Delete it. Start over."

In a prose plugin, the LLM following this literally would write a test file in a
framework that isn't installed, try to run it, fail because no runner exists, and
never write any production code. The Iron Law becomes a deadlock.

---

## Recommendations

### R1: Add a "no test infrastructure" degradation path to tdd (HIGH)

The tdd skill needs a third branch after reading the build config:

```
Found test command -> use it
Uncertain -> ask
No test infrastructure (no test script, no framework installed, no test files) ->
  fall back to prose-native verification:
  - "Test" = the case.md scenario or plan.md acceptance criterion
  - "RED" = confirm by code inspection that the criterion is not yet satisfied
  - "GREEN" = the criterion is satisfied (verified by /review, not a runner)
  - "REFACTOR" = clean up while preserving criterion satisfaction
  - Still write automated tests IF the plan scoped adding a test framework
```

### R2: Move triangulation into the tdd skill (MEDIUM)

The "triangulation (generalise only on the 2nd example)" rule should live in the tdd
skill's GREEN phase, not only in implement's inline prose. When implement invokes
/tdd, the LLM should get complete TDD guidance including triangulation from the tdd
skill itself.

### R3: Add double-loop description to tdd skill (LOW)

The tdd skill should at least reference the double-loop pattern for BDD-driven work,
even if the orchestration lives in implement. A sentence like "When scenarios drive
the work, each scenario becomes an outer acceptance test; use inner RED->GREEN->
REFACTOR cycles to drive out the units" would bridge the gap.

### R4: implement should handle "no test command" gracefully (HIGH)

implement line 380-381 delegates test command discovery entirely to /tdd. If /tdd
hits the "no test infrastructure" path, implement should:
- NOT block the build
- Fall back to its own verify commands (typecheck + lint + skill-check)
- Note that automated test coverage is absent and flag for /review

### R5: Add a prose-native TDD variant to the methodology (MEDIUM)

Consider whether the project needs a formal "prose TDD" variant that maps the
RED->GREEN->REFACTOR concepts to code-review-driven verification. The current
assumption that a mechanical test runner always exists is incorrect for this
project's own domain.

---

## Appendix: Files Reviewed

| File | Role |
|------|------|
| `skills/tdd/SKILL.md` | TDD skill (built, v1.0.0) |
| `skills/tdd/SKILL.md.tmpl` | TDD skill template (identical to built -- no macros) |
| `skills/tdd/testing-anti-patterns.md` | TDD anti-patterns reference |
| `skills/implement/SKILL.md` | Implement skill (built, v2.0.0) |
| `skills/implement/SKILL.md.tmpl` | Implement skill template |
| `skills/coding-standards/references/testing.md` | Testing checklist (ISTQB/Google standard) |
| `scripts/generators/index.ts` | RESOLVERS registry |
| `scripts/generators/gen-anti-shortcut.ts` | Anti-shortcut clause resolver |
| `package.json` | Build config (no test script) |

## Evidence Basis

- **Confirmed:** package.json has no `test` script (Read output)
- **Confirmed:** Zero `*.test.*` or `*.spec.*` files exist in the project (find output)
- **Confirmed:** No other build config files exist (ls output)
- **Inferred:** The LLM behavior at runtime (deadlock path) is inferred from skill prose
  -- not confirmed by actual execution. The inference follows the skill's own
  decision tree (read config -> uncertain -> ask).
