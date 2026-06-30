# Testing Checklist

applies-to: always

Test quality and coverage, grounded in ISTQB test-design techniques and Google's
review standard. (The per-scenario acceptance check — does each case-file scenario
have a faithful test — lives in the main flow, not here.) For each item that
applies, cite `file:line` (the test, or the untested code).

- **Boundary values untested** — empty / 0 / negative / max / overflow / null edges not covered. [ISTQB: Boundary Value Analysis]
- **Equivalence classes uncovered** — representative cases from each input class missing. [ISTQB: Equivalence Partitioning]
- **Failure/negative paths untested** — error, rejection, invalid-input branches with no test. [ISTQB; Google]
- **Test does not actually fail on a bug** — assertion too weak; would stay green if the code broke. [Google]
- **Test is over-complex / unfocused** — convoluted assertions, poor separation of concerns. [Google]
- **Coverage gap** — new public function with zero tests; changed function still only tested for old behavior. [Google]
