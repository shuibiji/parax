# Testing Checklist

applies-to: always

Test quality and coverage, grounded in the ISTQB CTFL syllabus (v4.0.1), Google's
review standard, and Fowler's non-determinism catalog. Apply each check to the
confirmed behavior and test level. Cite `file:line` for the test or untested code;
the calling workflow owns full requirement and CASE acceptance.

## Design coverage (is the changed behavior tested)

- **Boundary values untested** — empty / 0 / negative / max / overflow / null edges not covered; boundaries are where implementations are most often misplaced or omitted. [ISTQB CTFL 4.2.2: Boundary Value Analysis]
- **Equivalence classes uncovered** — no representative case for an input class, including the invalid partitions. [ISTQB CTFL 4.2.1: Equivalence Partitioning]
- **Failure/negative paths untested** — error, rejection, invalid-input, permission-denied branches with no test. [ISTQB: negative testing]
- **Coverage gap** — new public function with zero tests; changed function still only tested for old behavior. For a utility used in several places, check whether caller tests actually cover its own contract or a direct behavior test is missing. [Google: tests belong in the same change]
- **Relevant input and concurrency cases** — single-element collections, Unicode and special characters, and concurrent access are covered where the actual interface permits them. [ISTQB CTFL 4.2.1–4.2.2; CWE-362]
- **Security enforcement untested** — no test exercises a required security behavior, such as rejecting unauthenticated or unauthorized requests, enforcing a rate limit, sanitizing input, or applying the project's CSRF/CORS policy. [OWASP WSTG]

## Assertion quality

- **Test cannot fail on a bug** — assertion too weak or tautological (e.g., asserts only that no exception is thrown); would stay green if the code broke. [Google: "will the tests actually fail when the code is broken?"]
- **Test is over-complex / unfocused** — convoluted assertions, concerns not separated between test methods. [Google: "don't accept complexity in tests"]
- **Dependent expectations or hidden behavior** — expectations computed by the production algorithm, or setup and helper logic that hide the behavior being tested. Derive expectations independently. Loops, helpers, and related assertions are judged by whether they still prove the behavior, not by syntax alone. [SWE at Google: "Don't Put Logic in Tests"]

## Determinism & isolation

- **Shared state between tests** — tests mutate shared fixtures/globals/records, so they pass in one order and fail in another. [Fowler: Lack of Isolation]
- **Unreliable async waiting** — fixed sleeps or tight timing assumptions make results depend on scheduling rather than observable completion. [Fowler: Asynchronous Behavior]
- **External dependencies at the wrong test level** — isolate remote services where the test requires controlled inputs; authorized integration checks may exercise the real boundary. Distinguish those results and report unavailable services. [Fowler: Remote Services]
- **Uncontrolled time and environment** — clock, timezone, locale, unseeded random data, or assertions about unordered results change outcomes across valid runs. [Fowler: Time; ISTQB: reproducibility]

When Implement writes or changes tests, it also applies the test-double and helper rules
in the complete TDD material already loaded by Implement. Other callers check whether the actual
doubles and helpers preserve the behavior and dependencies that their tests claim to prove.
