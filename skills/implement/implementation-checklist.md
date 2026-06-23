# Implementation Checklist

**Load this reference when:** writing or changing production code — before you
write a routine, and again before you claim a task is done.

## Overview

Building a reviewed requirement is not free-form coding. The plan said what to
build; the scenarios said how to know it works. Your job is to build exactly
that, build it well, and prove it before claiming completion.

**Core principle:** Build exactly what was specified — nothing more, nothing
less, the right way — and show evidence, never assert it.

These are the universal rules: they hold on every task regardless of what you
build. Domain-specific rules (security, performance, data migration, and the
like) are loaded separately by the skill when the diff touches that domain — they
are not repeated here. For test construction specifics, read
@../tdd/testing-anti-patterns.md.

## The Iron Laws

```
1. BUILD WHAT WAS SPECIFIED — nothing missing, nothing extra, nothing misbuilt
2. PLAN THE ROUTINE BEFORE YOU WRITE IT — problem, reuse, test, then code
3. NO COMPLETION CLAIM WITHOUT FRESH VERIFICATION EVIDENCE
```

---

## Rule 1: Build exactly what was specified

Before writing, list what the plan and scenarios actually ask for. After writing,
diff what you built against that list on three axes:

- **Missing** — a requirement skipped, half-built, or claimed but not implemented.
- **Extra** — a feature nobody asked for, a speculative "nice to have,"
  configurability or abstraction the requirement never needed.
- **Misunderstood** — the right feature built the wrong way, or the wrong problem
  solved.

`Extra` is a defect, not generosity. Speculative code you add "in case it's needed
someday" is dead weight the reviewer must read, test, and maintain.

### Gate Function

```
BEFORE coding: write the requirement list (from plan + scenarios).
AFTER coding:  walk each requirement → built / not built / built differently.
  Any "extra" not traceable to a requirement → delete it or justify it to the user.
  Any "missing" → it is not done.
```

---

## Rule 2: Plan the routine before you write it

For each non-trivial routine, before typing the body:

1. **State the problem** the routine solves in one sentence.
2. **Check for existing code first** — a standard-library function, an existing
   helper, a project utility. Reuse beats reinvention; a redundant parallel
   solution is its own kind of scope creep.
3. **Decide how you will test it** — name the cases, including the edge cases,
   before the implementation exists.
4. Only then write the body.

### Gate Function

```
BEFORE writing a routine body:
  Ask: "Does this already exist in the stdlib or this codebase?"
    IF yes: reuse it.
  Ask: "What are the cases — including edges — and how will I test them?"
    IF you can't name them: you don't understand the routine yet. Stop and think.
```

---

## Rule 3: One responsibility per unit

Each file, class, and routine does one clear thing with a well-defined interface.
Decompose so each unit can be understood and tested on its own.

- A routine name is a strong verb-plus-object that describes everything it does.
  If you can't name it without "and," it does more than one thing.
- Length is set by the routine's logic, not by an arbitrary line count — but a
  routine that has grown long or deeply nested is a signal to extract.

### Red Flags

- A name with "and" / "manager" / "util" hiding several jobs.
- A function you have to scroll to read.
- A file that two unrelated changes both have to touch (shotgun surgery).

---

## Rule 4: Error handling on every failure path

- Handle the failure paths, not just the happy path. Validate inputs at the
  boundary; reject invalid input rather than limping on with it.
- Prefer guard clauses (handle the error and return early) over deep nesting.
- No empty catch blocks. No swallowed errors. An error caught and ignored is a
  bug that hides until production.
- Raise and catch errors at the right level of abstraction — don't leak a
  low-level failure as-is through a high-level interface.

### Gate Function

```
FOR each call that can fail (I/O, parse, network, lookup, allocation):
  Ask: "What happens when this fails?"
    IF the answer is "nothing / it's swallowed / it crashes unhandled": fix it.
```

---

## Rule 5: DRY without premature abstraction

Two truths held at once:

- **Don't duplicate** a logic block. Verbatim duplication is a defect — change it
  once and the copies rot.
- **Don't abstract on the first instance.** Pull a shared abstraction when a
  second real use appears, not in anticipation of one. An abstraction built for a
  single caller is speculative generality.

The line: extract on the second real duplication, not the first guess.

---

## Rule 6: Routine hygiene

Small rules that keep a routine honest:

- **Few parameters.** A long parameter list usually means the routine does too
  much or the params want to be one object. Don't reuse an input parameter as a
  working variable.
- **No flag arguments.** A boolean that switches the routine between two
  behaviors is two routines wearing one name.
- **No hidden side effects.** A routine named to compute should not also mutate
  global state.
- **A valid return on every path.** Every branch returns a defined, valid value —
  no path falls through to `undefined` by accident.
- **Named constants, not magic numbers.** Replace a bare `86400` or `0.22` with a
  named constant that says what it means.

---

## Rule 7: Tests verify real behavior

- Tests assert what the code does, not what a mock does. (Full anti-pattern set:
  @../tdd/testing-anti-patterns.md.)
- Cover the task's edge cases — the boundaries you named in Rule 2.
- Tests are **F.I.R.S.T.**: Fast, Independent (no shared state, any order),
  Repeatable (same result every run), Self-validating (pass/fail, no manual
  reading), and written Timely (with or before the code, per TDD).

---

## Rule 8: Follow the planned file structure

- Put code where the plan said it goes. If the plan's structure turns out wrong,
  that is a design-level finding — raise it, don't silently route around it.
- Watch what this change contributes to file size: a new file that is already
  large, or an existing file this change grows significantly, is a signal to
  split. (Judge what your change added — not pre-existing size.)

---

## Rule 9: Verification before completion

```
NO COMPLETION CLAIMS WITHOUT FRESH VERIFICATION EVIDENCE
```

If you have not run the verification command in this message, you cannot claim it
passes. "Should pass," "looks right," and "I'm confident" are not evidence.

### The Gate Function

```
BEFORE claiming any status or expressing satisfaction:
  1. IDENTIFY: what command proves this claim?
  2. RUN:      execute the full command, fresh.
  3. READ:     full output, exit code, failure count.
  4. VERIFY:   does the output confirm the claim?
                 NO  → state the actual status, with evidence.
                 YES → state the claim, with evidence.
  Skip any step = claiming, not verifying.
```

| Claim | Requires | Not sufficient |
|-------|----------|----------------|
| Tests pass | Test output: 0 failures | A previous run, "should pass" |
| Build succeeds | Build command: exit 0 | Linter passed, logs look fine |
| Bug fixed | The original symptom now passes | Code changed, assumed fixed |
| Regression test works | Red→green cycle verified | It passed once |
| Requirement met | Line-by-line against the list (Rule 1) | Tests pass |

### Red Flags — STOP

- "should," "probably," "seems to."
- "Great! / Perfect! / Done!" before running the check.
- About to commit or push without verification.
- Trusting a sub-agent's "success" without reading its diff.

---

## Quick Reference

| Rule | The one question |
|------|------------------|
| 1 Spec | Did I build all of it, only it, the right way? |
| 2 Plan | Does it exist already, and how will I test it? |
| 3 One job | Can I name this unit without "and"? |
| 4 Errors | What happens when this call fails? |
| 5 DRY | Second real use yet, or am I guessing? |
| 6 Hygiene | Few params, no flags, no hidden writes, named constants? |
| 7 Tests | Real behavior, edge cases, F.I.R.S.T.? |
| 8 Structure | Where the plan said, not bloating a file? |
| 9 Verify | Did I run it and read the output before claiming? |

## The Bottom Line

Build the specified thing, build it as one clear responsibility per unit with
every failure path handled, and run the verification before you say it works.
Evidence before claims, always.
