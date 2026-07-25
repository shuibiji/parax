# Correctness Checklist

applies-to: write-time — the plan touches backend code or an API;
review-time — SCOPE_BACKEND=true OR SCOPE_API=true

Logic, concurrency, and failure-handling defects that make code behave wrong or
fail unsafely. For each item that applies to the diff, cite `file:line` and the
offending code. Skip items the diff does not touch.

## Boundaries & indexing

- **Off-by-one** — wrong boundary, ±1 in a loop, index, or range. [CWE-193]
- **Unvalidated index** — an index, computed or from input, used without checking it stays within bounds. [CWE-129]

## Values & arithmetic

- **Missing null check** — a value that can be null/undefined dereferenced or used without guarding. [CWE-476]
- **Uninitialized variable** — a variable read on some path before it is assigned. [CWE-457]
- **Integer overflow / underflow** — arithmetic that can exceed or wrap below the type's range. [CWE-190, CWE-191]
- **Divide by zero** — a divisor that can be zero reaches a division. [CWE-369]
- **Lossy numeric conversion** — a conversion between numeric types that silently truncates or distorts the value. [CWE-681]

## Logic & operators

- **Incorrect comparison** — wrong comparison or an inverted condition. [CWE-697]
- **Wrong operator** — the wrong operator changes the logic (`&` vs `&&`, `=` vs `==`, `<` vs `<=`). [CWE-480]
- **Missing default case** — a switch/match/multi-branch expression with no default branch, so an unhandled value falls through silently. [CWE-478]

## Concurrency

- **Race condition** — shared state mutated concurrently without synchronization. [CWE-362]
- **TOCTOU** — state checked, then used, and it can change in between. [CWE-367]

## Failure handling & resources

- **Infinite loop** — a loop whose exit condition can never be reached. [CWE-835]
- **Swallowed / mishandled errors** — empty catch, error not propagated, failure path unhandled, wrong error type. [CWE-755]
- **Resource leak** — a file, connection, socket, or handle acquired but not released after use, especially on the error path. [CWE-772]
