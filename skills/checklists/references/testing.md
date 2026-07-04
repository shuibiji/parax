# Testing Checklist

applies-to: always

Test quality and coverage, grounded in the ISTQB CTFL syllabus (v4.0.1), Google's
review standard, and Fowler's non-determinism catalog. (The per-scenario acceptance
check — does each case-file scenario have a faithful test — lives in the main flow,
not here.) For each item that applies, cite `file:line` (the test, or the untested
code).

## Design coverage (is the changed behavior tested)

- **Boundary values untested** — empty / 0 / negative / max / overflow / null edges not covered; boundaries are where implementations are most often misplaced or omitted. [ISTQB CTFL 4.2.2: Boundary Value Analysis]
- **Equivalence classes uncovered** — no representative case for an input class, including the invalid partitions. [ISTQB CTFL 4.2.1: Equivalence Partitioning]
- **Failure/negative paths untested** — error, rejection, invalid-input, permission-denied branches with no test. [ISTQB: negative testing]
- **Coverage gap** — new public function with zero tests; changed function still only tested for old behavior. [Google: tests belong in the same change]

## Assertion quality

- **Test cannot fail on a bug** — assertion too weak or tautological (e.g., asserts only that no exception is thrown); would stay green if the code broke. [Google: "will the tests actually fail when the code is broken?"]
- **Test is over-complex / unfocused** — convoluted assertions, concerns not separated between test methods. [Google: "don't accept complexity in tests"]
- **Logic in tests** — operators, loops, or conditionals steering the test, or expected values computed by re-running the production algorithm instead of stated as literals. [SWE at Google: "Don't Put Logic in Tests"]

## Determinism & isolation

- **Shared state between tests** — tests mutate shared fixtures/globals/records, so they pass in one order and fail in another. [Fowler: Lack of Isolation]
- **Bare sleeps for async** — a fixed sleep awaiting an async result instead of a callback or polling. [Fowler: Asynchronous Behavior]
- **Real remote services in tests** — a test calls a live network service instead of a test double. [Fowler: Remote Services]
- **Unwrapped clock** — a test reads the real system clock instead of a substitutable one. [Fowler: Time]
