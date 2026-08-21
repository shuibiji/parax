# Workflow Acceptance Matrix

This matrix records the current direct, partial-chain, complete-chain, and persistence contracts. `Covered` means a production boundary and an observing test both exist.

## Direct invocation

| Invocation | Observable contract | Evidence | Status |
|---|---|---|---|
| `plan` | Publishes a new or revised project-level plan only after explicit Accept; Revise re-asks; Reject leaves no final plan; a later separate requirement preserves the earlier plan | `test/skill-e2e-plan-confirmation-effects.test.ts`, `test/skill-e2e-plan-preference-effect.test.ts` | Covered |
| `autoplan` with a plan | Runs plan-review, plan-eng-review, then the Final Approval Gate; hands the reviewed plan to plan-case | `test/skill-e2e-autoplan-chain.test.ts` | Covered |
| `plan-review` with a plan | Reviews premises/direction and updates the selected plan/report | `test/skill-e2e-planning-voice-phases.test.ts`, `test/skill-e2e-plan-review-interruption-recovery.test.ts` | Covered |
| `plan-eng-review` with a plan | Reviews implementation architecture/errors/tests and writes engineering plan substance | `test/skill-e2e-planning-voice-phases.test.ts`, `test/skill-e2e-review-finding-floor.test.ts` | Covered |
| `plan-case` with a plan | Reads BDD, produces a flat embedded CASE section, validates it, and preserves the plan as primary | `test/skill-e2e-plan-case-outside-review.test.ts`, `test/bdd-format-contract.test.ts` | Covered |
| Required-plan skill without a plan | Offers/runs `plan`, then resumes its original consumer; decline/headless paths produce no fabricated business output | `test/skill-e2e-prerequisite-inline-plan.test.ts`, `test/skill-e2e-exception-branches.test.ts` | Covered |
| `implement` standalone | Builds directly from the request using TDD and selected checklists | `test/skill-e2e-main-workflows.test.ts:337`, `test/skill-e2e-implement-interruption-recovery.test.ts` | Covered |
| `review` standalone | Reviews the effective diff without claiming plan-scope clearance; an empty branch/worktree diff reports nothing to review and writes no fake clean record | `test/skill-e2e-main-workflows.test.ts`, `test/skill-e2e-review-dual-voice.test.ts`, `test/skill-e2e-exception-branches.test.ts` | Covered |
| `ship` standalone | Performs ordinary pre-landing review and delivery while skipping plan-scoped checks | `test/skill-e2e-ship-mode-routing.test.ts:260`, `test/skill-e2e-ship-outward.test.ts` | Covered |

## Planning review and CASE combinations

| Selected-plan state | Required behavior | Evidence | Status |
|---|---|---|---|
| No planning reviews | Warn and require an explicit continuation decision; never fabricate review evidence | `test/skill-e2e-plan-case-review-combinations.test.ts:81` | Covered |
| Only plan-review | Warn that engineering review is absent; offer plan-eng-review/Autoplan or explicit continuation | `test/skill-e2e-plan-case-review-combinations.test.ts:87` | Covered |
| Only plan-eng-review | Warn that direction/premises review is absent while preserving engineering evidence | `test/skill-e2e-plan-case-review-combinations.test.ts:93` | Covered |
| Both current and clean | Continue to CASE generation | `test/skill-e2e-plan-case-review-combinations.test.ts:99` | Covered |
| Plan-review later than plan-eng-review | Warn that engineering review may not cover the final plan and require a decision | `test/skill-e2e-plan-case-review-combinations.test.ts:108` | Covered |
| Engineering findings unresolved | Warn with the actual findings; headless/no-authorization stops, while explicit continuation may proceed | `test/skill-e2e-plan-case-review-combinations.test.ts:117` | Covered |
| Engineering risk explicitly accepted | Carry behavior-level mitigation into CASE; implementation-only mitigation stays in the plan | `test/skill-e2e-plan-case-review-combinations.test.ts:127` | Covered |

## Implementation gate

| State | Required behavior | Evidence | Status |
|---|---|---|---|
| Pipeline with clean plan-eng-review | Read full plan and optional embedded CASE, then execute TDD | `test/skill-e2e-pipeline-gates.test.ts` | Covered |
| Pipeline with risk-accepted plan-eng-review | Preserve accepted risk/mitigation and continue | `test/skill-e2e-pipeline-gates.test.ts` | Covered |
| Pipeline with issues-found plan-eng-review and no durable acceptance | Warn clearly; explicit current-run acceptance may continue, but a headless run without authorization stops | `test/skill-e2e-pipeline-gates.test.ts` | Covered |
| Pipeline missing plan-eng-review | Stop before code; plan-review or explicit authorization is not a substitute | `test/skill-e2e-pipeline-gates.test.ts:607` | Covered |
| Pipeline CASE missing | Require an explicit decision before continuing; CASE is strongly recommended but not the engineering hard gate | `test/skill-e2e-pipeline-gates.test.ts` | Covered |
| Standalone | No plan-scoped checks; TDD and checklists still apply | `test/skill-e2e-main-workflows.test.ts:337` | Covered |

## Partial chains

| Chain | Handoff asserted | Evidence | Status |
|---|---|---|---|
| `plan → plan-review` | Direct direction review locates and reads the selected plan | `test/skill-e2e-prerequisite-inline-plan.test.ts`, `test/skill-e2e-planning-voice-phases.test.ts` | Covered |
| `plan → plan-eng-review` | Direct engineering review locates and reads the selected plan | `test/skill-e2e-prerequisite-inline-plan.test.ts`, `test/skill-e2e-planning-voice-phases.test.ts` | Covered |
| `plan → plan-review → plan-eng-review` | Both direct reviews persist independently; plan-review cannot substitute for plan-eng-review | `test/skill-e2e-plan-case-review-combinations.test.ts`, `test/skill-e2e-pipeline-gates.test.ts` | Covered |
| `plan → plan-review → plan-eng-review → plan-case` | Independent plan-case consumes both current review records and publishes CASE in the same living plan | `test/skill-e2e-plan-case-review-combinations.test.ts`, `test/skill-e2e-plan-case-outside-review.test.ts` | Covered |
| `plan → autoplan` | Autoplan locates the plan, runs both reviews, persists final approval, and hands off to plan-case without generating CASE | `test/skill-e2e-pipeline-handoffs.test.ts`, `test/skill-e2e-autoplan-chain.test.ts` | Covered |
| `plan → plan-eng-review → implement` | A real engineering-review record opens the hard gate; clean, durable-risk, and explicit current-run acceptance branches are distinct | `test/skill-e2e-pipeline-gates.test.ts` | Covered |
| `plan → plan-eng-review → implement → review` | Review audits the actual diff against the selected plan and embedded CASE | `test/skill-e2e-pipeline-handoffs.test.ts`, `test/skill-e2e-pipeline-gates.test.ts` | Covered |
| `plan → plan-eng-review → implement → review → ship` | Ship consumes the pipeline review state and retains its own pre-landing review | `test/skill-e2e-pipeline-handoffs.test.ts`, `test/skill-e2e-ship-mode-routing.test.ts` | Covered |
| `implement → review` standalone | Review consumes the diff produced by a prior no-plan implementation run | `test/skill-e2e-pipeline-handoffs.test.ts` | Covered |
| `review → ship` standalone | Ship reads the prior standalone audit as audit-only evidence, not plan clearance | `test/skill-e2e-pipeline-handoffs.test.ts` | Covered |
| `implement → review → ship` standalone | Three fresh runs share one no-plan repository; the diff and audit hand off without fabricating plan or ship records | `test/skill-e2e-pipeline-handoffs.test.ts`, `test/pipeline-handoff-e2e-contract.test.ts` | Covered |

## Shuffled and abandoned flows

| Scenario | Required behavior | Evidence | Status |
|---|---|---|---|
| Planning reviews run in reverse order | Do not infer readiness from order alone; a later plan-review makes earlier engineering evidence potentially stale and requires an explicit decision | `test/skill-e2e-plan-case-review-combinations.test.ts` | Covered |
| Review runs before implementation and there is no diff | Report nothing to review, write no clean review record, and leave state unchanged | `test/skill-e2e-exception-branches.test.ts` | Covered; paid rerun passed on 2026-08-21 |
| A proposed plan is rejected | Remove the staged file; publish no final plan | `test/skill-e2e-plan-confirmation-effects.test.ts` | Covered |
| A later separate requirement is created | Read the earlier plan, choose separate-requirement mode, publish a second plan, and preserve the earlier plan byte for byte | `test/skill-e2e-plan-confirmation-effects.test.ts` | Covered; paid rerun passed on 2026-08-21 |
| Multiple credible plans exist | Show every candidate and require an exact choice; never pick newest filename or mtime | `test/plan-selection-policy.test.ts`, `test/skill-e2e-exception-branches.test.ts` | Covered |

## Complete chain

| Chain | Contract | Evidence | Status |
|---|---|---|---|
| `plan → autoplan → plan-case → implement → review → ship` | Six independent runs hand off one living plan, planning approval, embedded CASE, project diff, review clearance, and delivery state | `test/skill-e2e-pipeline-handoffs.test.ts` | Covered |

Autoplan includes only plan-review, plan-eng-review, and the Final Approval Gate. The recommended chain lists plan-case separately because CASE generation is its own required-plan stage. The production first-run guidance states `plan → autoplan → plan-case → implement → review → ship` in `scripts/resolvers/preamble/gen-first-run-guidance.ts`.

## Confirmation behavior

| Workflow | Current behavior | Evidence |
|---|---|---|
| Direct `plan` | The completed staged plan is not published until Accept. Revise edits and re-asks; Reject removes staging and publishes nothing. | `test/skill-e2e-plan-confirmation-effects.test.ts` |
| Direct `plan-review` / `plan-eng-review` | Findings are presented as user decisions before the selected plan is edited. The real-agent format suite reaches each skill's first decision; finding-floor tests verify the resulting accepted/rejected record shape. | `test/skill-e2e-auq-format.test.ts`, `test/skill-e2e-review-finding-floor.test.ts` |
| `autoplan` | Intermediate review questions are auto-decided by the six principles. Premise confirmation and the Phase 3 Final Approval Gate remain user decisions and cannot be silently auto-approved. | `test/autoplan-never-auto-decide.test.ts`, `test/skill-e2e-autoplan-chain.test.ts` |
| `plan-case` | Review-readiness warnings and genuinely unmapped behavior require a decision. Once the CASE survives coverage, outside review, and validation, plan-case publishes it without a second general content-approval question. | `test/skill-e2e-plan-case-review-combinations.test.ts`, `test/skill-e2e-plan-case-outside-review.test.ts` |

The reference is similar where the business actions overlap, but not identical. Its Autoplan auto-decides intermediate questions and surfaces taste/user-challenge decisions at a final gate (`~/.cache/parax-gstack-ref/autoplan/SKILL.md.tmpl:43-47`, `:116-126`). Direct `plan-ceo-review` keeps every scope change as an explicit user opt-in (`~/.cache/parax-gstack-ref/plan-ceo-review/SKILL.md.tmpl:60-68`), while direct `plan-eng-review` asks for the review target before any repository read and stops again on a complexity reduction decision (`~/.cache/parax-gstack-ref/plan-eng-review/SKILL.md.tmpl:40-46`, `:141-149`). Its `office-hours` flow requires user approval for mode, premises, and architectural alternatives before they enter the design document (`~/.cache/parax-gstack-ref/office-hours/SKILL.md.tmpl:95-102`, `:409-452`). The reference has no plan-case business stage, so there is no corresponding CASE-publication confirmation to copy.

## External channels and interruptions

| Scenario | Observable contract | Evidence | Status |
|---|---|---|---|
| Both planning outside channels usable | Blind Claude reads the complete base artifact without conclusions; contextual Codex reads the same exact base block plus primary/prior findings; both return before synthesis | `test/autoplan-dual-voice-checks.test.ts`, `test/skill-e2e-planning-voice-phases.test.ts` | Covered; real rerun passed on `gpt-5.6-sol` |
| One planning outside channel unavailable | Use only the result that returned; do not claim two-voice consensus | `test/skill-e2e-planning-voice-degradation.test.ts` | Covered |
| Both outside channels unavailable | Record/surface unavailability and follow the phase's stated continuation policy | `test/skill-e2e-planning-voice-degradation.test.ts` | Covered |
| Parent and Agent-child response models differ | Fail the paid run based on assistant response models, not request/system labels | `test/helpers/session-runner.ts`, `test/agent-sdk-runner.test.ts`, `test/e2e-harness.test.ts` | Covered |
| Autoplan interrupted and rerun | Incomplete run cannot grant final planning approval; rerun resumes from durable evidence | `test/skill-e2e-autoplan-interruption-recovery.test.ts` | Covered |
| Implement interrupted and rerun | Reads existing diff/tests and resumes at the first unfinished unit | `test/skill-e2e-implement-interruption-recovery.test.ts` | Covered |
| Plan review interrupted and rerun | Incomplete correction is not treated as final; the rerun validates and replaces one plan file once | `test/skill-e2e-plan-review-interruption-recovery.test.ts`, `test/plan-artifact-cli.test.ts` | Covered |
| Review interrupted and rerun | Partial fixes grant no clearance; complete rerun publishes the clean verdict through ordinary append-only audit writes | `test/skill-e2e-review-interruption-recovery.test.ts`, `test/review-log-roundtrip.test.ts` | Covered |
| Ship interrupted and rerun | VERSION, remote SHA, and existing PR state prevent repeated outward actions; each completed invocation appends its own audit row | `test/skill-e2e-ship-interruption-recovery.test.ts`, `test/version-tools.test.ts`, `test/ship-release-bash-run.test.ts`, `test/ship-outward-run.test.ts`, `test/review-log-roundtrip.test.ts` | Covered |
| Runner timeout / early stop | Retain transcript and terminate the descendant process group | `test/session-runner-timeout.test.ts`, `test/session-runner-early-stop.test.ts` | Covered |

## Logical artifact checks

| Contract | Evidence | Status |
|---|---|---|
| Plan is project-level; branch filename segment is provenance, not ownership | `test/plan-selection-policy.test.ts`, `test/plan-selection-prose.test.ts` | Covered |
| Multiple credible plans require a user choice; newest mtime never wins | `test/plan-selection-policy.test.ts:52-81` | Covered |
| REVIEW precedes terminal CASE | `test/plan-artifact-sections.test.ts`, `test/plan-artifact-cli.test.ts` | Covered |
| CASE is embedded and flat; no real `##` grouping | `test/bdd-format-contract.test.ts`, `test/plan-artifact-sections.test.ts` | Covered |
| Implement/review/ship do not mutate plan or CASE | `test/artifact-handoff-guards.test.ts`, `test/pipeline-handoff-e2e-contract.test.ts` | Covered |
| No plan/CASE hash, fingerprint, separate CASE artifact, or mtime freshness | Production scan plus migrated contract tests | Covered |

## Persistence mechanics

The approved mechanism is intentionally single-file and append-only:

- New plans, revised plans, CASE, and review reports stage complete content, validate it, then replace one target file once through a unique temporary path. Plan publication uses no file lock.
- The review ledger performs an ordinary JSONL append for every audit event. It has no ship identity deduplication and no `write-once` command.
- Ship rerun safety comes from actual outward state: VERSION, local/remote Git SHA, and an existing PR/MR. A completed rerun appends another ship audit row for the same version and commit.
- There is no multi-file transaction, cross-file rollback, or consistency/recovery protocol between Markdown publication and JSONL audit writes. A later run reads real state and retries only the missing operation.

Evidence: `test/plan-artifact-publication.test.ts`, `test/plan-artifact-cli.test.ts`, `test/review-log-roundtrip.test.ts`, and `test/skill-e2e-ship-interruption-recovery.test.ts`.
