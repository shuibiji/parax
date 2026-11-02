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
- **Unhandled reachable value** — a switch/match/branch misses a value that can actually occur. Consider input constraints, exhaustive type checks, and existing guards before treating a missing default as a defect. [CWE-478]
- **Incomplete value propagation** — a new enum, status, or type constant is not handled by actual storage, filters, branches, or display consumers. Read the necessary consumers outside the diff, not just reference matches. [Google: Functionality]
- **Field, type, or time mismatch** — an ORM field does not match the schema or selected fields, a conversion changes a value across an interface, or time windows disagree about the covered interval. Verify actual definitions and consumers. [CWE-704; Google: Functionality]

## Concurrency

- **Race condition** — shared state mutated concurrently without synchronization. [CWE-362]
- **TOCTOU** — state checked, then used, and it can change in between. [CWE-367]
- **Non-atomic creation or transitions** — read-check-write or find-or-create can duplicate records without the required uniqueness guarantee; state transitions update without the expected prior state. Check the real data constraints and concurrency behavior. [CWE-362; CWE-367]

## Failure handling & resources

- **Infinite loop** — a loop whose exit condition can never be reached. [CWE-835]
- **Swallowed / mishandled errors** — empty catch, error not propagated, failure path unhandled, wrong error type. [CWE-755]
- **Resource leak** — a file, connection, socket, or handle acquired but not released after use, especially on the error path. [CWE-772]

Check partial completion and required side effects on every applicable path. When a
judgment depends on a caller, data constraint, or runtime fact, read that evidence or
state what remains unverified.
