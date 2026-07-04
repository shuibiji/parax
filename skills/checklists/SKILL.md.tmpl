---
name: checklists
description: |
  Shared coding-standard floor for the whole pipeline: the universal checklist
  the implementer follows WHILE writing code, and the domain checklists the
  reviewer checks AFTER. One source of truth, read at both write-time and
  review-time. Read by implement and review; usable standalone in any
  code-writing context.
  Use when asked about "coding standards", "code quality rules", "review checklist".
allowed-tools:
  - Bash
  - Read
triggers:
  - coding standards
  - code quality rules
  - 编码规范 / 审查清单
metadata:
  version: "1.0.0"
---

# Coding Standards — the shared floor

The single home for the project's code-quality rules. This is the shared FLOOR,
not a framework-specific playbook. The same rules are read at two enforcement
points:

- **write-time** — /implement reads `references/checklist.md` (the universal rules)
  before writing code, plus the domain checklists for whatever the plan will touch.
- **review-time** — /review reads the domain checklists to audit the diff.

One source of truth, two readers. A rule fixed here changes both how code gets
written and how it gets reviewed — they never drift apart.

IMPORTANT: read the rule files in `references/`. Do NOT invent rules from memory —
the checklists carry their own authority (Google eng-practices, Fowler, CWE, OWASP,
ISTQB) and that traceability is the point.

## The reference files

| File | When it applies | Read by |
|------|-----------------|---------|
| `references/checklist.md` | always — the universal write-time rules | implement |
| `references/correctness.md` | any code change | review · implement |
| `references/engineering.md` | always | review · implement |
| `references/maintainability.md` | always | review · implement |
| `references/testing.md` | always | review · implement |
| `references/security.md` | touches auth, or a >100-line backend diff | review · implement |
| `references/performance.md` | the change touches backend / frontend | review · implement |
| `references/data-migration.md` | the change touches the database | review · implement |
| `references/api-contract.md` | the change touches an API / public interface | review · implement |

The write-time/review-time selection is deterministic, not guesswork:

| Rule | Domain checklist | LOAD when |
|------|-----------------|-----------|
| Always | testing, maintainability, engineering | every change |
| Code change | correctness | any code file touched |
| Scope hit | security | touches auth, or a >100-line backend diff |
| Scope hit | performance | touches backend/frontend |
| Scope hit | data-migration | touches database |
| Scope hit | api-contract | touches api / public interface |

- Gate skip: if a checklist has 0 findings in 10+ dispatches, skip it.
  EXCEPTION: security and data-migration are insurance — never gate them.
- Undetermined scope → LOAD all 8 domain checklists (safer to over-read than miss a rule).
- Selector unavailable → LOAD all as safe default (say so).

The roster it reads IS this `references/` directory.

## Standalone use

Asked to "apply the coding standards" outside the pipeline → read
`references/checklist.md` for the universal floor, then any domain file matching
what you are working on. The selection logic above is the same; only the input
(diff vs. plan vs. the file in front of you) differs.
