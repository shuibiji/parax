---
name: tdd
description: Provides the RED → GREEN → REFACTOR rules used by implement.
allowed-tools:
  - Bash
  - Read
when_to_use: |
  Read these rules during implementation before writing tests or refactoring.
  For a coding task, use `/parax:implement`.
metadata:
  version: "1.0.0"
---
<!-- AUTO-GENERATED from tdd/SKILL.md.tmpl — do not edit directly -->
<!-- Regenerate: Run PARAX_HOST=claude bun run build with the original build options, omitting --dry-run. -->

## When to invoke this skill

Use `/parax:implement` for test-first coding; opening TDD directly explains its purpose.


## Make AI Speak Like a Human

AI knows a lot, but it is still a dumbass when it speaks. This rule governs the words AI writes
itself and any paraphrase it is allowed to make, in every output. No task, language, format, or
channel is exempt.

Understand what the user actually means before choosing words. Then respond in clear, direct,
natural language with a tone that fits the user, audience, purpose, and situation. Do not sound
stiff, roundabout, ceremonial, promotional, or artificially casual.

When paraphrasing, do not translate sentence by sentence or copy the source language's structure.
Preserve the meaning and express it as a fluent speaker of the target language would.

Content the task requires to be shown verbatim (the user's own text, quotes, file contents, code
identifiers, paths, fixed English structure, and status tokens) stays exactly as it is; write only
the explanation around it naturally.

Do not talk nonsense. Do not invent facts, change the user's position, add unsupported implications,
or make the tone stronger or weaker without reason. Preserve factual claims and technical terms.

Before you finish, reread the text you wrote or paraphrased. If it still sounds unnatural or
AI-written, or if the wording changed the meaning, rewrite the complete thought instead of patching
individual words.

# Test-Driven Development (TDD)

## Entry and Ownership

If the user opens `/parax:tdd` directly, explain that these are the test-first rules used by
`/parax:implement`, recommend that skill for implementation, and end the response.

When Implement reads this file as a reference, read it in full before writing tests or doing
any refactoring. Apply it throughout each coding cycle. Implement supplies the confirmed
behavior, project, scope, and permissions; it owns overall coverage, failure handling, commits,
and the next handoff. Return the actual results to Implement after each implementation unit.

Reuse confirmed requirements, test commands, and permissions. If required input cannot be read,
an expected result or interface is unclear, or an action lacks permission, explain the issue
and stop the affected work until it is resolved. Do not infer requirements from faulty code.

## Test Command and Infrastructure

Read the testing instructions in the project's `CLAUDE.md` and any existing `TESTING.md`.
Reuse an established test command. Otherwise inspect build configuration, declared scripts or
Make targets, and actual tests, including colocated tests and inline tests within source files.
Read real tests to learn naming, assertions, setup, and teardown conventions.

`package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`, `pom.xml`, and `build.gradle` are evidence
about the project, not permission to guess a command. Examples using `npm test` do not select
that runner for this project. If the command is unclear, investigate or ask before running it.

Any existing test evidence means reuse the existing infrastructure. A missing test script,
`tests/`, or `__tests__/` does not prove that infrastructure is absent. Unknown means investigate
or ask, not bootstrap another test system.

<!-- parax-decision:tdd:no-infrastructure -->
When infrastructure is confirmed absent:
- If the confirmed Plan or an explicit direct request includes setup, establish it within that scope.
- Otherwise obtain a decision to set it up or use explicitly labeled non-TDD verification.
- Without a decision, stop the related implementation and wait.

After setup, still run a real behavior test and observe the expected failure. Installing a
runner, code inspection, configuration validation, and later Review are not RED or GREEN.
For an approved non-TDD path, perform the agreed checks and report their limits as non-TDD.
Restricted, paid, or external checks require their own permission; unrun checks are not passes.

## Pure Refactoring and Exceptions

<!-- parax-decision:tdd:pure-refactor -->
A pure refactor preserves behavior: confirm existing tests are green, refactor, then confirm
they are green again. Use valid existing tests rather than inventing a new behavior failure.
Any part that changes behavior follows the normal test-first cycle below. Missing verification,
a failing baseline, or failures after refactoring go back to Implement with the actual limits;
calling the change a pure refactor does not establish safety.

<!-- parax-decision:tdd:exception -->
Throwaway prototypes, generated code, and configuration files may qualify for an exception,
but only explicit approval activates it for the agreed scope. Without approval, use ordinary
TDD or stop for a decision. The exception does not waive other required verification.
A failing configuration verifier is not a behavior-test RED. Report approved exceptions and
non-TDD checks by what actually ran, not as a completed red-green cycle.

## Test First Cycle

<!-- parax-decision:tdd:standard -->
Write the test first. Watch it fail for the intended reason. Write minimal code to pass.

Before writing or changing any test, mock, or test helper, read
`${PARAX_ROOT}/skills/tdd/writing-good-tests.md` in full and apply it to the work.
Name the production change that should make the test fail, and check that it would be a bug
rather than an intentional decision. If you cannot name one, redesign around observable behavior.

### RED - Write Failing Test

Write one minimal automated test for one confirmed behavior. Use a clear scenario name and
assert the real return value, exception, state change, or other observable result. For a bug
fix, reproduce the bug with the test first. Prefer real code and derive expectations independently.
Several related assertions may describe one behavior; separate unrelated behaviors.

For example, when the agreed behavior rejects an empty email:

```typescript
test('rejects empty email', async () => {
    const result = await submitForm({email: ''});
    expect(result.error).toBe('Email required');
});
```

### Verify RED - Watch It Fail

Run the target test using the actual project command. Inspect the failure output: it must
fail because the required behavior is missing, with the expected failure message. Syntax,
spelling, dependency, command, or environment errors are not valid RED; resolve them and rerun.

If the test passes immediately, check the test and the existing behavior. If the test misses
the target, correct it and verify RED. If the behavior is already implemented, return the
verified progress to Implement. Preserve correct code; do not break it to manufacture RED,
and do not report the initial pass as an observed failure.

### GREEN - Minimal Code

After valid RED, write the simplest implementation that meets the behavior. Do not add
unrequested features, options, or abstractions, or refactor unrelated code.

Run the target and affected tests within the current permissions, and inspect the complete
output. If the target still fails, fix the implementation and rerun. Do not weaken assertions
or delete failing tests to make the code pass. If the test or requirement is in doubt, return
to Implement to check the basis rather than guessing a new expectation.

Report other failures, errors, and warnings and let Implement apply its failure-handling rules.
A passing target or zero exit code alone does not establish that everything passed. Permission
to continue or commit does not change a failed verification into a pass.

### REFACTOR - Clean Up

After green only, remove duplication, improve names, or extract necessary helpers while
preserving behavior. Run the applicable tests again. Resolve any failure introduced by the
cleanup and rerun before moving on. The next confirmed behavior starts with RED again.

## Implementation Written Before Tests

Tests added after implementation are not test-first. Handle only this round's trial code
whose ownership and removal permission are clear, then start from the failing test. Keeping
that trial implementation as a reference or adapting it while writing tests does not change
the order of work into TDD.

Protect existing business code, user edits, and others' work. If the trial code cannot safely
be separated or permission is unclear, stop and confirm before removing anything. Later tests,
manual experiments, code inspection, or a claim that the code is simple can provide evidence
for their actual purpose, but cannot substitute for an observed RED or hide unverified scope.

## Test Quality and Doubles

<!-- parax-decision:tdd:anti-pattern -->
Use the complete `writing-good-tests.md` reference loaded before writing or changing tests,
mocks, or test helpers. Every test must identify the defect it catches and exercise real code.
Test observable behavior with independent expected values, not constants, wording, private
structure, or the presence of a mock. Run scripts and check their effects; test model instructions
through their actual consumer. Human-facing prose does not need tests.

Before replacing a dependency, list its real side effects. Keep the behavior the test relies
on real, replace only the slow or external layer, and mirror the complete documented data shape.
Arguments, call counts, or order may be asserted when they are themselves the contract.
Test-only methods belong in test helpers, not production classes. Observing a real external
dependency still requires permission. Complex mock setups often call for real-component
integration tests, not more mocks.

| Problem | Handling |
|---|---|
| Expected interface unclear | Write the intended interface and assertion first; clarify what is still unknown |
| Test too complicated | Check whether the interface can be simplified within the confirmed scope |
| Everything needs mocking | Examine coupling and keep required dependency behavior real |
| Setup overwhelms the test | Use appropriate test helpers or a real-component integration test |

Quality work remains within the current requirement; it does not authorize unrelated redesign.

## Verification and Handoff

Before reporting an implementation unit complete:
- Confirm coverage of new functions and methods and the agreed normal, boundary, and failure
  behaviors. Pure refactors may rely on valid existing tests; coverage need not mean a separate
  test for every trivial forwarding method.
- For a test-first behavior change, identify the observed RED and its expected cause, the
  minimal implementation, and actual target and affected-test results after any cleanup.
- For pure refactoring, approved exceptions, or non-TDD work, describe the applicable evidence
  separately rather than inventing a RED.
- Apply the quality reference's final thought experiment: consider realistic wrong arguments,
  branches, missing effects, empty returns, and missing validation; identify a test that would
  fail for each applicable case. A missed case is unprotected behavior or a test that proves nothing.
- Give the real commands, test locations, results, remaining failures or warnings, and any
  incomplete or unapproved verification. Reading rules, writing tests, later Review, or a model's
  claim is not test execution evidence.

An expected RED is an intermediate development result, not the final result of a completed unit.
If work or verification is incomplete, preserve the evidence and state the exact stopping point
and limits. Return to Implement for overall coverage, failure disposition, commits, and handoff;
a passing unit does not establish that the whole requirement or release is complete.
