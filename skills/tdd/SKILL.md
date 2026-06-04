---
name: tdd
version: 1.0.0
description: |
  Test-driven development discipline: RED (failing test first) → GREEN (minimal
  code) → REFACTOR. Language/framework agnostic; reads the project build config
  to find the test command, asks when uncertain, never guesses. Read by execute,
  or used standalone in any code-writing context.
  Use when asked to "write tests first", "TDD", 测试驱动.
allowed-tools:
  - Bash
  - Read
triggers:
  - write tests first
  - TDD
  - 测试驱动
preamble-tier: 1
---

<!-- PREAMBLE (tier 1) -->
<!-- preamble:env -->
Detected env (runtime/branch/repo-mode/slug) is provided by the entrypoint (src/cli.ts).
Voice: lead with the point, concrete, no AI-vocab. Completion status: DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT.
<!-- /PREAMBLE -->

A reference discipline, not a pipeline flow. Read by execute before coding (and usable directly).

## The loop (per minimal unit)
1. **RED** — write one failing test for the behavior (from the scenario's Given/When/Then, or
   for a bug, a test that reproduces it = regression). Run it; confirm it fails for the right reason.
2. **GREEN** — write the minimum code to make it pass. Nothing speculative.
3. **REFACTOR** — clean up; all tests still pass.

## Test command
Read the project build config (package.json / pom.xml / build.gradle / pyproject.toml /
Cargo.toml / go.mod) to determine the test command. Uncertain → ask the user. Never guess.
(This project: Bun → `bun test`.)

## Iron Law
No production code without a failing test that demands it. One behavior per test. Then asserts a
verifiable outcome, not "it works".
