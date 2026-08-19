# Maintainability Checklist

applies-to: always

Code smells that make code hard to change, from Fowler's refactoring catalog.
Especially relevant for AI-written code. For each item that applies to the diff,
cite `file:line`. Skip items the diff does not touch.

- **Long method** — function doing too much; should be split. [Fowler: Long Method]
- **Large class/module** — too many responsibilities in one unit. [Fowler: Large Class]
- **Long parameter list** — too many parameters; pass an object. [Fowler: Long Parameter List]
- **Primitive obsession / magic values** — bare literals in logic instead of named constants; any URL, port, or hostname repeated in a touched file must be centralized in one named constant or an existing configuration source before this item can pass. [Fowler: Primitive Obsession]
- **Data clumps** — the same group of values always passed together. [Fowler: Data Clumps]
- **Duplicate code** — the same logic in 2+ places; extract a shared helper. [Fowler: Duplicate Code]
- **Dead code** — assigned-but-unread variables, never-called functions, commented-out blocks. [Fowler: Dead Code; CWE-561, CWE-563]
- **Redundant / no-op code** — updates that change nothing, fields derivable from others. [CWE-1164]
- **Switch/conditional abuse** — growing switch that should be polymorphism/lookup. [Fowler: Switch Statements]
- **Excessive coupling** — a unit reaching deep into another's internals. [Fowler: Feature Envy / Inappropriate Intimacy]
- **Message chains** — `a.b().c().d()` train tying caller to structure. [Fowler: Message Chains]
- **Speculative generality** — an abstraction, hook, or parameter added for a need that does not exist yet (solution-level over-engineering belongs to the engineering checklist). [Fowler: Speculative Generality]
