# Writing Good Tests

Read this reference in full before writing or changing tests, adding mocks, or adding test helpers.
Apply it to the actual tests: every test names a defect it catches and exercises real code.

## Name the Defect

If an existing test reproduces the target defect, run it directly. Write a new test only for
a confirmed gap. Before writing its body, state which production change should make it fail. Would that change
be a bug or an intentional decision? A useful test catches a wrong branch, argument, missing
state change, boundary failure, or broken contract. If no such change comes to mind, redesign
the test around an observable behavior.

Derive expectations independently. Use literal values or hand-checked fixtures, including
literal expected values in table-driven tests. Do not use the code under test or its helpers
to calculate the expectation: both sides can share the same bug and still compare equal.

For a query builder, derive `tag:"urgent"` by hand and compare the real result with that literal.
Calling the same builder once to get the expected value and again to get the actual value does
not test the result.

A test that fails only when a constant, exact wording, or private structure is intentionally
changed protects the decision rather than the behavior. Instead of asserting a retry constant,
exercise a failing operation and check the agreed retry limit and that no extra attempt occurs.

## Exercise the Actual Boundary

Run scripts with controlled inputs and assert their output, side effects, or exit codes.
Exercise configuration through the code that consumes it. Test instructions for models through
the actual consumer's behavior. Matching source text does not prove that a script or instruction
works; prose written for people does not need tests.

Test your code's contract at its boundary: the route it registers, query it emits, or payload
it produces. Framework internals belong to the framework's tests. If upstream behavior genuinely
surprises you, add one narrow characterization test that names the assumption you depend on.

Constructors, getters, constants, and simple forwarding need their own tests only when they
validate, normalize, supply defaults, derive results, enforce constraints, or cause side effects.
Otherwise test the first consumer-visible result that depends on them. Cover the behavior, not
every method with a redundant test.

Keep each test focused on one behavior with a clear scenario name, expected interface, and
observable result. Related assertions may describe the same behavior. Tests needed for the
implementation belong in the implementation work; do not add tests merely to satisfy a process,
and do not describe tests added afterward as test-first development.

## Test Real Behavior, Not the Mock

Mocks isolate dependencies; they are not the result being tested. Assert the real component's
behavior, such as a navigation element the component actually renders, rather than whether a
`sidebar-mock` element exists. If the assertion checks the mock itself, remove the mock or that
assertion and test the component's observable result.

Arguments, call counts, and ordering are legitimate assertions when they are part of the
required contract. Make doubles specific enough that the wrong branch cannot pass: use distinct
fixtures or spies for success, error, and malformed responses rather than one permissive fake.

## Understand Dependencies Before Replacing Them

When replacing a real dependency, list its side effects first. Keep the effects
the test depends on real, and replace only the slow or external operation underneath them.
If duplicate detection reads a configuration write, mocking away that write defeats the test;
isolating slow server startup while preserving the write keeps the relevant behavior real.

When uncertain, run against the real implementation first and observe what must happen, within
the current execution permissions. The need to understand a dependency does not authorize paid,
external, or otherwise restricted calls. If the required observation is not permitted, explain
the limit and obtain a decision before proceeding.

Build mock data from the real interface and its documentation. Mirror the complete documented
response structure, including fields consumed downstream, not just fields in today's assertion.
Do not silently omit metadata, IDs, or other fields because the immediate test does not read them.

## Keep Test Utilities Out of Production APIs

Cleanup and helper operations used only by tests belong in test utilities. A production method
must serve the actual business interface and respect ownership of the resource's lifecycle.
Do not add a method to a production class solely to make the test convenient.

If mock setup is larger than the test logic, misses real methods, or keeps breaking when the
mock changes, prefer an integration test using real components. When tests are difficult to
write, clarify the intended interface, examine coupling, and use appropriate helpers within
the current requirement. These rules do not authorize unrelated production refactoring.

## Before Finishing

Mentally change the production code in realistic ways. At least one test should fail for each
applicable mistake:
- A wrong constant or argument.
- The wrong branch handler.
- A missing state change or side effect.
- An empty or default return value instead of the required result.
- Missing validation for zero, empty, null, unauthorized, or malformed input.

If none fails, that behavior is unprotected or the test proves nothing. Address the gap within
the confirmed scope or report the limitation. This is a reasoning check on the tests, not a
claim that any unexecuted mutation or test passed.
