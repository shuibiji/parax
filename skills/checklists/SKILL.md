---
name: checklists
description: Provides shared technical quality rules for writing code and reviewing changes.
allowed-tools:
  - Bash
  - Read
when_to_use: |
  Use when the user asks to explain shared coding standards, apply them before coding,
  or check specific files, code, or a diff independently of a full workflow.
metadata:
  version: "1.0.0"
---
<!-- AUTO-GENERATED from checklists/SKILL.md.tmpl — do not edit directly -->
<!-- Regenerate: Run PARAX_HOST=claude bun run build with the original build options, omitting --dry-run. -->

## When to invoke this skill

Use to look up a rule or check a clearly identified code scope without running a full workflow.


## Make AI Speak Like a Human

AI knows a lot, but it is still a dumbass when it speaks. This rule governs the words AI writes
itself and any paraphrase it is allowed to make, in every output. No task, language, format, or
channel is exempt.

Understand what the user actually means before choosing words. Then respond in clear, direct,
natural language with a tone that fits the user, audience, purpose, and situation. Do not sound
stiff, roundabout, ceremonial, promotional, or artificially casual.

When paraphrasing, do not translate sentence by sentence or copy the source language's structure.
Preserve the meaning and express it as a fluent speaker of the target language would.

Content the task requires to be shown verbatim (the user's own text, quotes, file contents, code
identifiers, paths, fixed English structure, and status tokens) stays exactly as it is; write only
the explanation around it naturally.

Do not talk nonsense. Do not invent facts, change the user's position, add unsupported implications,
or make the tone stronger or weaker without reason. Preserve factual claims and technical terms.

Before you finish, reread the text you wrote or paraphrased. If it still sounds unnatural or
AI-written, or if the wording changed the meaning, rewrite the complete thought instead of patching
individual words.

# Shared Technical Standards

Use these materials against the confirmed requirements, project conventions, and actual code.
Read each selected material in full before applying it. The technical sources in the materials
explain the rules; a finding still needs evidence from this task.

- /parax:implement reads the selected standards before coding and checks the result afterward.
  Its test-first work follows `/parax:tdd`.
- /parax:qa reads the standards for the scope of an authorized repair.
- On Claude, /parax:review and /parax:ship use the shared review step after their core checks.
  It handles review selection, execution, merging, confidence, scoring, actions, and records.
  Codex skips this checklist round.
- Standalone use explains rules or checks the user's explicit target, as described below.

## Choose the task

**Rule lookup:** for a named domain, read that domain's complete material and explain the
checks, when they apply, and their basis. For a general request for the shared standards,
read all eight domain materials. Without an actual code target, deliver an explanation,
not a claim that code was checked.

**Writing or standalone checking:** use the confirmed files, interfaces, data, behavior,
and existing project conventions. A calling workflow supplies any applicable facts from
its Plan, CASE, approved design, or QA result. Without a Plan, use the explicit request.
Use available, applicable upstream facts; a missing optional artifact does not require
running the planning chain. If a necessary fact is missing, state the limitation and pause
only the judgment that depends on it. Continue the checks that have enough evidence.

For a target that will be created, select standards from the confirmed behavior and read
related code that already exists. Apply the rules before coding, then check the produced
code. An existing target that cannot be read is a read failure, not a new-file task.

## The reference files

All paths in the table are relative to `${PARAX_ROOT}/skills/checklists/`.
Read the exact files under `${PARAX_ROOT}/skills/checklists/references/`.

| Checklist | write-time LOAD (from the plan's file list) | review-time DISPATCH (from the diff scope) |
|-----------|---------------------------------------------|--------------------------------------------|
| `references/testing.md` | always | always |
| `references/maintainability.md` | always | always |
| `references/engineering.md` | always | always |
| `references/correctness.md` | the plan touches backend code or an API | SCOPE_BACKEND=true OR SCOPE_API=true |
| `references/security.md` | the plan touches auth, frontend, or a backend change expected to exceed 100 lines | SCOPE_AUTH=true OR SCOPE_FRONTEND=true OR (SCOPE_BACKEND=true AND diffLines > 100) |
| `references/performance.md` | the plan touches backend or frontend | SCOPE_BACKEND=true OR SCOPE_FRONTEND=true |
| `references/data-migration.md` | the plan touches the database | SCOPE_MIGRATIONS=true |
| `references/api-contract.md` | the plan touches an API / public interface | SCOPE_API=true |

**Review-time dispatch economics — review only, NEVER applied at write time:**

- Small diff (< 50 changed lines): the subagent round is skipped; the main
  critical pass covers it inline. Force flags (`--<name>`,
  `--all-checklists`) override this — they exist on the review side only.
- Adaptive gate (conditional checklists only — the always-on three never gate):
  a checklist with 0 findings in 10+ dispatches across the project's whole review
  history is skipped. EXCEPTION: security and data-migration are insurance — never gated.
- Diff base unresolvable → LOAD all 8 defensively.

**Write-time never skips a scoped-in checklist.** Undetermined scope, no file
list, or selection impossible → read ALL 8 (safer to over-read than miss a
security/migration rule — and say so).

Writing and standalone checking use only the **write-time LOAD** rules. Where that column
says "the plan", use the confirmed task scope, including an explicit request without a Plan.
An independent check of a diff still uses LOAD; receiving a diff does not start the full
review workflow. Scope that cannot be determined uses the table's all-eight fallback.

## Review materials

The shared review step also uses these materials at its own selection and execution points:

- `${PARAX_ROOT}/skills/checklists/references/simplification.md`: suggestions about structure
  the request did not need, with the suggested replacement and expected reduction.
- `${PARAX_ROOT}/skills/checklists/references/gap-sweep.md`: five groups of cross-category
  omissions, checked against the actual merged findings when the shared step activates it.

The calling workflow owns its core checklist at `${PARAX_ROOT}/skills/review/checklist.md`
and any applicable static design checks. Their order and execution belong to that workflow.
The eight domain materials above are the standards for writing and independent checking.

## Apply the selected rules

Read the complete target and the direct consumers, tests, configuration, or interface
specifications needed for each judgment. A filename, keyword match, or path list does not
prove behavior. When a material or required target cannot be read, name the exact path and
actual error, stop the dependent checks, and report the remaining scope as partial.

Apply each rule to the real language, framework, database version, input constraints, and
project contract. A longer file, repeated literal, or framework choice alone is not a defect.
Check actual consumers before calling code unused; test-only calls do not establish a
production use, while a test helper is judged by its test use. Check public and framework
entry contracts before treating a missing ordinary call expression as dead code.

For a finding, cite the location, triggering code, concrete impact, and a suitable correction.
Read sensitive content only within the current task's permission. Redact secrets in quotations
and reports while retaining the location and the evidence needed to explain the issue.
Read the definitions behind framework-generated behavior. If a necessary runtime or deployment
fact is unavailable, say what remains unverified instead of replacing it with a confident claim.
Harmless repetition, already-protected behavior, unreachable cases, and problems already
resolved by this change are suppressed only when those conditions actually hold.

Additional commands, tests, repairs, and external observations follow the current task's
contract and permission. Reading a test, proposing a test, or returning `test_stub` is not
proof that the test ran. In Implement, testing and test doubles follow the complete TDD rules;
other callers keep their own execution and verification responsibilities.

## Deliver the result

- Rule lookup: explain the rules and their applicability.
- Writing: apply the rules to the implementation and tests, then return the actual checks
  and remaining limits to the coding task.
- Standalone check: report the files and behavior examined, actual findings, and limitations
  in natural language. A request to check code does not authorize repairs.
- Shared review: each selected domain returns its real findings using the calling step's
  findings protocol and its actual `checklist` name. A fix that deletes code does not change
  a normal domain finding into a simplification result. Simplification returns its own
  advisory results only when actually selected and completed; skipped or failed checks
  keep that state. Gap sweep reads the merged results and returns additional findings,
  no additions, or its actual failure under the same calling step.

A successful check with no findings is different from an unread target or failed execution.
The caller owns confidence handling, merging, scoring, dispositions, formal records, and
whole-task acceptance. Report only the reading, analysis, execution, or changes that actually
happened; shared standards do not establish complete Plan or CASE acceptance by themselves.
