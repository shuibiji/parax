---
name: bdd
version: 1.0.0
description: |
  BDD scenario rules: Gherkin quality standards and anti-patterns. A reference
  rule-set read on demand by case-review during scenario generation, or consulted
  directly. Available in any code-writing context.
  Use when asked about "BDD rules", "Gherkin scenario quality", "scenario anti-patterns".
allowed-tools:
  - Read
triggers:
  - BDD rules
  - Gherkin quality
  - 场景规则 / BDD 规范
preamble-tier: 1
---

<!-- PREAMBLE (tier 1) -->
<!-- preamble:env -->
Detected env (runtime/branch/repo-mode/slug) is provided by the entrypoint (src/cli.ts).
Voice: lead with the point, concrete, no AI-vocab. Completion status: DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT.
<!-- /PREAMBLE -->

A reference rule-set, not a flow. Read by case-review (and consultable directly).

## Quality rules
- Each scenario: `### title` + Given/When/Then + a Traces table row `| Traces | SC-N | CN-N |`.
- **Then is a verifiable terminal state**, not an action: "returns X" / "throws Y" / "state = Z",
  never "the operation succeeds" / "calls the service".
- No hedging words (should / probably / generally / 应该 / 可能 / 视情况). One Given+When → exactly one Then.
- Error paths: `Then throws {ExceptionType}` + `And error message contains "{fragment}"`.
- Activation: `config.key=value` or `Always active` only.

## Anti-patterns to avoid
- Then describing an action instead of a terminal state.
- One scenario testing multiple behaviors (name contains "and"/"且" → split).
- Background holding preconditions only some scenarios need.
- Error scenario missing exception type or message fragment.

Coverage counts ONLY Traces rows, never prose mentions (`src/scenario.ts` + `src/traceability.ts`).
