---
name: checklists
description: Provides the shared domain coding standards used by both implement and review.
allowed-tools:
  - Bash
  - Read
when_to_use: |
  Use when the user wants ParaX coding standards inspected or applied without running
  the full implementation or review workflow, such as “show the coding standards” or “apply the quality rules”.
metadata:
  version: "1.0.0"
---
<!-- AUTO-GENERATED from checklists/SKILL.md.tmpl — do not edit directly -->
<!-- Regenerate: PARAX_HOST=claude bun run build -->

## When to invoke this skill

Use to inspect or apply the same quality rules without running either full workflow.


## Make AI Speak Like a Human

AI knows a lot, but it is still a dumbass when it speaks. This rule governs the words AI writes
itself and any paraphrase it is allowed to make, in every output. No task, language, format, or
channel is exempt.

Understand what the user actually means before choosing words. Then respond in clear, direct,
natural language with a tone that fits the user, audience, purpose, and situation. Do not sound
stiff, roundabout, ceremonial, promotional, or artificially casual.

Preserve meaning instead of copying wording. Never translate sentence by sentence or carry the
source language's structure into the target language. Rewrite the thought as a fluent speaker would
naturally express it.

Content the task requires to be shown verbatim (the user's own text, quotes, file contents, code
identifiers, paths, fixed English structure, and status tokens) stays exactly as it is; write only
the explanation around it naturally.

Do not talk nonsense. Do not invent facts, change the user's position, add unsupported implications,
or make the tone stronger or weaker without reason. Preserve factual claims and technical terms.

Before returning an answer, read it once more. If it still sounds unnatural or AI-written, or if the
wording changed the meaning, rewrite the complete thought instead of patching individual words.

# Coding Standards — the shared floor

The single home for the project's code-quality rules. This is the shared FLOOR,
not a framework-specific playbook. The same rules are read at two enforcement
points:

- **write-time** — /implement reads the domain checklists for whatever the work
  will touch (the plan's file list, or the request's expected touch-set when
  running without a plan), before writing code, and builds to them.
- **review-time** — /review reads the domain checklists to audit the diff.

One source of truth, two readers. A rule fixed here changes both how code gets
written and how it gets reviewed — they never drift apart.

IMPORTANT: read the rule files in `references/`. Do NOT invent rules from memory —
the checklists carry their own authority (Google eng-practices, Fowler, CWE, OWASP,
ISTQB) and that traceability is the point.

## The reference files

The write-time/review-time selection is deterministic, not guesswork — one rule
table, rendered from a single source, read at both enforcement points:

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

The roster it reads IS the eight **domain** checklists in this `references/` directory —
the eight rows of the table above. They are the shared floor: /implement builds to them,
/review audits against them.

`references/gap-sweep.md` is NOT one of them and is NOT in that table. It is a review-only
adversarial pass — /review dispatches it after the domain checklists have run, and hands
it their findings so it can hunt for what they missed. It has no write-time role: there is
nothing to "build to" in it, and /implement never reads it.

`skills/review/checklist.md` is also NOT one of them. /review (Step 2.3) and /ship (Step 9)
read it directly and apply it themselves against the diff before any domain checklist is
dispatched. It is not in the table above, is never dispatched, and is not part of the
standalone selection below. /implement does not read it: it is a review-time pass, not a
write-time standard.

## Standalone use

Asked to "apply the coding standards" outside the pipeline → read the domain
files matching what you are working on, using the selection logic above. Only the
input (diff vs. plan vs. the file in front of you) differs.
