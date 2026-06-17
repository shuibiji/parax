# Correctness Checklist

applies-to: always

Logic and concurrency defects that make code behave wrong. For each item that
applies to the diff, cite `file:line` and the offending code. Skip items the diff
does not touch.

- **Off-by-one** — wrong boundary, ±1 in loop/index/range. [CWE-193]
- **Incorrect comparison / boolean logic** — wrong operator, inverted condition, De Morgan slip. [CWE-697]
- **Missing null/empty check** — value that can be null/undefined/empty used without guarding. [CWE-476]
- **Integer overflow / wraparound** — arithmetic that can exceed the type's range. [CWE-190]
- **Race condition** — shared state mutated concurrently without synchronization. [CWE-362]
- **TOCTOU** — state checked, then used, and it can change in between. [CWE-367]
- **Swallowed / mishandled errors** — empty catch, error not propagated, failure path unhandled, wrong error type. [OWASP A10:2025; SmartBear; Microsoft]
