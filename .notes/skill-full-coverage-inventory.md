# 21-Skill Business and Coverage Inventory

This inventory reflects the current 21 templates. It records business behavior, producer/consumer wiring, and present test evidence. It does **not** approve atomic publication, transaction/recovery semantics, or the review-log write protocol.

## Shared generation layer

- **21 Claude skills and 10 carved sections:** discovered from templates and rendered through the resolver registry.
- **17 Codex skills:** `hosts/codex.ts:41` intentionally skips `codex`, `careful`, `freeze`, and `unfreeze`.
- **Both hosts:** `test/resolver-render-matrix.test.ts` renders every current template, checks unresolved placeholders, host suppression, and path rewriting.
- **Freshness:** `scripts/gen-skill-docs.ts --dry-run` checks Claude and Codex generated products.
- **Role-free vocabulary:** `test/no-persona-workflow.test.ts` scans templates, resolvers, and both host products for the registered role/perspective terms.
- **Model routing:** `test/model-inheritance.test.ts` requires paid callers to omit a model or use the explicit `PARAX_EVALS_MODEL` override.
- **Dual-voice context:** planning and code review use blind Claude plus contextual Codex. Both receive one exact complete base block; only Codex receives primary/prior findings, and degraded runs cannot claim consensus (`scripts/resolvers/gen-planning-voice-protocol.ts:139-186`, `scripts/resolvers/gen-review-adversarial-step.ts:147-148`).

## Skill matrix

| # | Skill | Direct input / prerequisite | Output or state | Downstream consumer | Current evidence |
|---:|---|---|---|---|---|
| 1 | `plan` | User request; always direct-runnable | One project-level timestamped plan Markdown file | Planning reviews, CASE, implement, review, ship | `test/skill-e2e-plan-confirmation-effects.test.ts`, `test/skill-e2e-plan-preference-effect.test.ts`, `test/skill-e2e-pipeline-handoffs.test.ts` |
| 2 | `autoplan` | Existing selected plan; otherwise offer/run `plan` | Updates the selected plan through plan-review, plan-eng-review, and final approval | `plan-case` | `test/skill-e2e-autoplan-chain.test.ts`, `test/skill-e2e-autoplan-dual-voice.test.ts`, `test/skill-e2e-autoplan-interruption-recovery.test.ts` |
| 3 | `plan-review` | Existing selected plan; otherwise offer/run `plan` | Corrected plan body plus one current REVIEW section | `plan-eng-review`, `plan-case`, `implement` readiness context | `test/skill-e2e-planning-voice-phases.test.ts`, `test/skill-e2e-plan-review-interruption-recovery.test.ts`, `test/skill-e2e-prerequisite-inline-plan.test.ts` |
| 4 | `plan-eng-review` | Existing selected plan; otherwise offer/run `plan` | Engineering corrections, failure modes/tasks, one current REVIEW section | Required review pass for pipeline `implement`; input to CASE | `test/skill-e2e-planning-voice-phases.test.ts`, `test/skill-e2e-pipeline-gates.test.ts`, `test/skill-e2e-prerequisite-inline-plan.test.ts` |
| 5 | `plan-case` | Existing selected plan; otherwise offer/run `plan` | Replaces one terminal `## PARAX CASE REPORT` in the same plan | `implement`, `review`, `ship` | `test/skill-e2e-plan-case-review-combinations.test.ts`, `test/skill-e2e-plan-case-outside-review.test.ts`, `test/bdd-format-contract.test.ts` |
| 6 | `implement` | Explicit pipeline/standalone choice when no plan is selected | Project source/test diff and real test evidence | `review` | `test/skill-e2e-main-workflows.test.ts`, `test/skill-e2e-pipeline-gates.test.ts`, `test/skill-e2e-implement-interruption-recovery.test.ts` |
| 7 | `review` | Selected plan/CASE in pipeline, or current diff in standalone | Findings/verdict; never edits plan or CASE | `ship` clearance in pipeline; audit only in standalone | `test/skill-e2e-main-workflows.test.ts`, `test/skill-e2e-review-dual-voice.test.ts`, `test/skill-e2e-review-interruption-recovery.test.ts` |
| 8 | `ship` | Selected plan in pipeline, or no-plan standalone | Tests, pre-landing review, version/changelog/commits, push/PR when authorized | Terminal delivery | `test/skill-e2e-ship-mode-routing.test.ts`, `test/skill-e2e-ship-outward.test.ts`, `test/skill-e2e-ship-release-steps.test.ts`, `test/skill-e2e-ship-subagent-steps.test.ts`, `test/skill-e2e-ship-interruption-recovery.test.ts` |
| 9 | `bdd` | Direct rule reference; normally read by `plan-case` | No state; flat CASE quality contract | `plan-case` | `test/bdd-format-contract.test.ts`, `test/skill-e2e-plan-case-outside-review.test.ts` |
| 10 | `tdd` | Direct methodology or `implement` consumption | No parax artifact; RED/GREEN/REFACTOR evidence in project/tests | `implement` | `test/skill-e2e-tdd-branches.test.ts`, `test/skill-e2e-main-workflows.test.ts` |
| 11 | `checklists` | Direct technical reference or selected by code scope | Read-only domain standards | `implement` and `review` | `test/skill-e2e-checklist-consumption.test.ts`, `test/checklists-selection-rules.test.ts` |
| 12 | `careful` | Direct activation in Claude session | Session-scoped hook behavior; no durable business artifact | Claude Bash approval boundary | `test/careful-hook.test.ts`, `test/careful-prose-hook-parity.test.ts`, `test/skill-e2e-careful-activation.test.ts` |
| 13 | `freeze` | Direct path restriction | Freeze-boundary state | Claude Write/Edit hook and `unfreeze` | `test/freeze-hook.test.ts`, `test/freeze-setup-run.test.ts` |
| 14 | `unfreeze` | Existing or absent freeze state | Clears freeze-boundary state idempotently | Claude Write/Edit hook | `test/freeze-hook.test.ts`, `test/skill-behavior-coverage.test.ts` |
| 15 | `context-save` | Current project/session state | Project checkpoint Markdown | `context-restore` | `test/skill-e2e-context-checkpoint.test.ts`, `test/context-checkpoint-flow.test.ts` |
| 16 | `context-restore` | Saved checkpoint or empty state | Read-only handoff in conversation; no auto-execution | Human/current session | `test/skill-e2e-context-checkpoint.test.ts`, `test/context-checkpoint-flow.test.ts` |
| 17 | `learn` | Search/log/remove request | Project learning records | Templates carrying `PRIOR_LEARNINGS` | `test/learning-application-contract.test.ts`, `test/skill-e2e-learning-consumption.test.ts`, `test/learning-cli-contract.test.ts` |
| 18 | `plan-tune` | Direct preferences/stats request or question hook | Question preference/log state | AskUserQuestion resolution | `test/skill-e2e-plan-tune-installed-chain.test.ts`, `test/question-hooks.test.ts`, `test/resolver-question-tuning.test.ts` |
| 19 | `codegraph` | Direct probe/advice or generated preflight | No parax-owned graph artifact | Planning, implementation, review consumers | `test/codegraph-advisory-contract.test.ts`, `test/skill-e2e-codegraph-success.test.ts` |
| 20 | `parax-upgrade` | Direct upgrade or preamble upgrade state | Installed runtime and ownership state | All installed skills/hosts | `test/upgrade-check.test.ts`, `test/upgrade-identity-run.test.ts`, `test/upgrade-install-repair.test.ts` |
| 21 | `codex` | Direct external review request; plan optional | Review answer/trace and optional continuity pointer | Planning and diff-review workflows | `test/skill-e2e-codex-real.test.ts`, `test/skill-e2e-codex-planning-host.test.ts`, `test/skill-e2e-codex-continuity.test.ts` |

## Flow coverage

| Flow | Evidence |
|---|---|
| Direct `plan`, including Accept/Revise/Reject and a later separate requirement | `test/skill-e2e-plan-confirmation-effects.test.ts` |
| Required-plan skill with no plan | `test/skill-e2e-prerequisite-inline-plan.test.ts`, `test/skill-e2e-exception-branches.test.ts` |
| Direct planning outside reviews | `test/skill-e2e-planning-voice-phases.test.ts` |
| Planning reviews in either order and CASE combinations | `test/skill-e2e-plan-case-review-combinations.test.ts` |
| Standalone implement | `test/skill-e2e-main-workflows.test.ts` |
| Standalone review, including review-before-implement with no diff | `test/skill-e2e-main-workflows.test.ts`, `test/skill-e2e-review-dual-voice.test.ts`, `test/skill-e2e-exception-branches.test.ts` |
| Standalone ship | `test/skill-e2e-ship-mode-routing.test.ts` |
| `plan → autoplan` | `test/skill-e2e-pipeline-handoffs.test.ts` |
| `plan → plan-review → plan-eng-review → plan-case` | `test/skill-e2e-plan-case-review-combinations.test.ts`, `test/skill-e2e-plan-case-outside-review.test.ts` |
| `plan → plan-eng-review → implement → review → ship` | `test/skill-e2e-pipeline-gates.test.ts`, `test/skill-e2e-pipeline-handoffs.test.ts` |
| Standalone `implement → review → ship` | `test/skill-e2e-pipeline-handoffs.test.ts`, `test/pipeline-handoff-e2e-contract.test.ts` |
| Full `plan → autoplan → plan-case → implement → review → ship` | `test/skill-e2e-pipeline-handoffs.test.ts` |

## Deferred cells

The following are intentionally **not classified as Covered or Missing** until the user chooses a contract:

- plan/CASE/report atomic-write design;
- transaction boundaries and multi-file consistency;
- interruption recovery semantics for artifact publication;
- final review-log write protocol, ordering, idempotency, and relationship to Markdown publication.

Existing uncommitted code and tests in those areas remain frozen. They must not be used to claim that the contract is approved.

## Current result

Within the accepted scope, all 21 skills have a production business role, a named consumer or observable terminal effect, and free or paid evidence. No new skill is required. No auxiliary business artifact is known to be producer-only. Final no-eval verification passed on 2026-08-21 with 2714 pass, 167 skip, and 0 fail across 2881 tests in 253 files. Typecheck, lint, both host dry-runs, skill health, and 34 corpus/directory budget tests also passed. Exact paid reruns passed for the no-diff review stop, current-run engineering-risk acceptance, plan-case warning continuation, later separate-plan publication, the three-run standalone implement/review/ship handoff, and plan-falsification dual voices on the inherited `gpt-5.6-sol` route. Deferred artifact-write and review-log mechanics remain outside that result.
