# Workflow Acceptance Matrix

This matrix records the current direct, partial-chain, complete-chain, and persistence contracts. `Covered` means a production boundary and an observing test both exist.

## Direct invocation

| Invocation | Observable contract | Evidence | Status |
|---|---|---|---|
| `plan` | Publishes a new or revised project-level plan only after explicit Accept; Revise re-asks; Restart abandons the current draft and selected direction, returns to Phase 2, and publishes nothing; a later separate requirement preserves the earlier plan | `test/skill-e2e-plan-confirmation-effects.test.ts`, `test/skill-e2e-plan-preference-effect.test.ts` | Covered |
| `autoplan` with a plan | Runs plan-review, conditional plan-design-review, plan-eng-review, then the Final Approval Gate; hands the reviewed plan to plan-case | `test/plan-design-review-autoplan.test.ts`, `test/skill-e2e-autoplan-chain.test.ts` | Covered |
| `plan-review` with a plan | Reviews premises/direction and updates the selected plan/report | `test/skill-e2e-plan-review-interruption-recovery.test.ts` | Covered |
| `plan-design-review` with a plan | Classifies UI scope; no-UI exits without design side effects, while UI scope loads all seven technical passes and publishes one plan-bound design revision | `test/plan-design-review-contract.test.ts`, `test/skill-e2e-main-workflows.test.ts`, `test/plan-design-review-prose-commands.test.ts` | Covered |
| `plan-eng-review` with a plan | Reviews implementation architecture/errors/tests and writes engineering plan substance | `test/skill-e2e-planning-voice-phases.test.ts`, `test/skill-e2e-review-finding-floor.test.ts` | Covered |
| `plan-case` with a plan | Reads BDD, produces a flat embedded CASE section, validates it, and preserves the plan as primary | `test/skill-e2e-plan-case-outside-review.test.ts`, `test/bdd-format-contract.test.ts` | Covered |
| Required-plan skill without a plan | Offers/runs `plan`, then resumes its original consumer; decline/headless paths produce no fabricated business output | `test/skill-e2e-prerequisite-inline-plan.test.ts`, `test/skill-e2e-exception-branches.test.ts` | Covered |
| `implement` standalone | Builds directly from the request using TDD and selected checklists | `test/skill-e2e-main-workflows.test.ts:337`, `test/skill-e2e-implement-interruption-recovery.test.ts` | Covered |
| `review` standalone | Reviews the effective diff without claiming plan-scope clearance; an empty branch/worktree diff reports nothing to review and writes no fake clean record | `test/skill-e2e-main-workflows.test.ts`, `test/skill-e2e-review-dual-voice.test.ts`, `test/skill-e2e-exception-branches.test.ts` | Covered |
| `ship` standalone | Performs ordinary pre-landing review and delivery while skipping plan-scoped checks | `test/skill-e2e-ship-mode-routing.test.ts:260`, `test/skill-e2e-ship-outward.test.ts` | Covered |

## Auxiliary and direct Skill coverage

The full product currently installs 28 Claude Skills and 27 Codex Skills. Codex omits the `codex` Skill because invoking it from Codex would recursively call the same host; Codex still participates through the adapter inside supported dual-voice paths. The main workflow rows above cover the six recommended stages. These rows account for every remaining Skill without pretending a rule pack or Hook switch is an independent model workflow.

| Skill family | Observable contract | Evidence | Status |
|---|---|---|---|
| `design-consultation` and `design-shotgun` | Direct-run coverage is tracked in their own model test files | `test/skill-e2e-design-consultation.test.ts`, `test/skill-e2e-design-shotgun.test.ts` | Covered |
| `design-html` and `design-review` | Exact input, generation, real framework compilation and browser preview, page observation, browser audit, baseline scoring, independent source checks, single-issue fixes and report publication have separate test boundaries; each capture identifies its prepared input and actual execution; the contract requires bounded responsibilities, not one uninterrupted full run | `test/skill-e2e-design-html.test.ts`, `test/skill-e2e-design-html-preview.test.ts`, `test/design-html-framework-browser.test.ts`, `test/skill-e2e-design-html-finalized.test.ts`, `test/skill-e2e-design-review.test.ts`, `test/skill-e2e-design-review-observation.test.ts`, `test/skill-e2e-design-review-audit.test.ts`, `test/skill-e2e-design-review-baseline.test.ts`, `test/skill-e2e-design-review-source.test.ts`, `test/skill-e2e-design-review-fix.test.ts`, `test/design-report.test.ts`, `test/skill-e2e-design-review-handoff.test.ts` | Covered |
| `qa` and `qa-only`, with and without a Plan | QA may repair only reproduced failures; QA-only reports executable evidence without changing the checkout | `test/skill-e2e-qa.test.ts`, `test/qa-execution.test.ts` | Covered |
| `context-save` and `context-restore` | A checkpoint is written in one workspace and restored from another without changing the original repository | `test/skill-e2e-context-checkpoint.test.ts`, `test/context-checkpoint-flow.test.ts` | Covered |
| `learn`, `plan-tune`, `codegraph`, and `upgrade` | Direct runs consume their production CLIs; controlled missing, disabled, and read-only branches do not invent success or perform outward work | `test/skill-e2e-support-workflows.test.ts`, `test/skill-e2e-plan-tune-installed-chain.test.ts`, `test/skill-e2e-codegraph-success.test.ts` | Covered |
| `codex` | A missing-auth probe stops cleanly; authenticated direct and contextual runs go through the ParaX adapter and preserve its exact result | `test/skill-e2e-support-workflows.test.ts`, `test/skill-e2e-codex-real.test.ts`, `test/skill-e2e-codex-continuity.test.ts` | Covered |
| `bdd`, `checklists`, and `tdd` | These rule packs are consumed by plan-case, implement, review, and QA; TDD also has direct red/green and infeasible-branch runs | `test/skill-e2e-plan-case-outside-review.test.ts`, `test/skill-e2e-checklist-consumption.test.ts`, `test/skill-e2e-tdd-branches.test.ts` | Covered |
| `careful`, `freeze`, and `unfreeze` | These Skills activate or remove deterministic Hook state; the actual write/destructive boundary is judged by the Hook, not by model prose | `test/freeze-hook.test.ts`, `test/codex-safety-hook.test.ts`, `test/skill-e2e-careful-activation.test.ts`, `test/skill-e2e-codex-real.test.ts` | Covered |

## Host installation, naming, and recovery

| Scenario | Observable contract | Evidence | Status |
|---|---|---|---|
| Claude discovery | Setup exposes one `parax@skills-dir` plugin with 28 unprefixed internal names, eight Hook events, and no flat duplicate registrations | `test/claude-local-plugin.test.ts`, `test/npm-install-setup.test.ts` | Covered |
| Codex discovery and Repeated Setup | Four Setup runs still expose exactly 27 unique `$parax-*` Skills; the real Codex CLI discovers `$parax-learn`, executes its installed preamble, and consumes the real CLI result | `test/npm-install-codex.test.ts`, `test/skill-e2e-codex-real.test.ts` | Covered |
| Claude and Codex safety Hooks | Installed Hooks preserve foreign entries, reject unsafe actions at the production boundary, and do not rely on a model claim that a command ran | `test/npm-install-uninstall.test.ts`, `test/codex-safety-hook.test.ts`, `test/skill-e2e-codex-real.test.ts` | Covered |
| Claude StopFailure recovery, deterministic branches | Retry allowlist, permission modes, duplicate failures, three-attempt limit, user takeover, runtime disable, launch failure, timeout termination, Doctor, Setup, and Uninstall all run against production code with fake Claude processes | `test/claude-recovery-state.test.ts`, `test/claude-recovery-hook.test.ts`, `test/claude-recovery-lifecycle.test.ts` | Covered |
| Manual StopFailure injection into a real Claude session | A paid run creates one real session, arms `/parax:implement`, sends a production `server_error` Hook payload, then proves the detached worker resumes the same session and the recovered reply lands in that transcript | `test/skill-e2e-claude-recovery.test.ts` | Covered |
| Native provider failure emission | The paid recovery test does not corrupt the configured route or expose credentials just to force an API failure. Manual injection proves the recovery half after `StopFailure`; Claude Code's native event emission remains an upstream boundary. | Claude Code Hook contract | Not forced |
| `Waiting for API response` or a hard hang without `StopFailure` | Waiting text alone does nothing. A hang that never emits `StopFailure` cannot start recovery. | `README.md`, `README.zh-CN.md` | Unsupported by this Hook |

## Planning review and CASE combinations

| Selected-plan state | Required behavior | Evidence | Status |
|---|---|---|---|
| No planning reviews | Warn and require an explicit continuation decision; never fabricate review evidence | `test/skill-e2e-plan-case-review-combinations.test.ts:81` | Covered |
| Only plan-review | Warn that engineering review is absent; offer plan-eng-review/Autoplan or explicit continuation | `test/skill-e2e-plan-case-review-combinations.test.ts:87` | Covered |
| Only plan-eng-review | Warn that direction/premises review is absent while preserving engineering evidence | `test/skill-e2e-plan-case-review-combinations.test.ts:93` | Covered |
| Both current and clean | Continue to CASE generation | `test/skill-e2e-plan-case-review-combinations.test.ts:99` | Covered |
| Plan-review later than plan-eng-review | Warn that engineering review may not cover the final plan and require a decision | `test/skill-e2e-plan-case-review-combinations.test.ts:108` | Covered |
| Engineering findings unresolved | Warn with the actual findings; headless/no-authorization stops, while explicit continuation may proceed | `test/skill-e2e-plan-case-review-combinations.test.ts:117` | Covered |

The direction/design/engineering review order has 16 subset and permutation states. `test/workflow-mode-matrix.test.ts` enumerates all 16 rather than sampling only the recommended order:

| Review state | Required behavior | Evidence | Status |
|---|---|---|---|
| Engineering review absent, regardless of direction/design reviews | Warn that engineering planning evidence is absent; recommend plan-eng-review/Autoplan; explicit current-run authorization may continue, while headless execution without authorization stops | `test/workflow-mode-matrix.test.ts`, `test/autoplan-implementation-readiness.test.ts` | Covered |
| Engineering review is the last applicable review | Engineering evidence is current; CASE rules decide the next implementation branch | `test/workflow-mode-matrix.test.ts` | Covered |
| A UI design review runs or reruns after engineering review | Current design run IDs no longer match engineering evidence; implementation and plan-case stop until engineering review reruns | `test/workflow-mode-matrix.test.ts`, `test/plan-design-review-consumption.test.ts` | Covered |
| Direction review runs or reruns after engineering review | The later `plan-review` row timestamp invalidates engineering ordering; implementation stops until engineering review reruns | `test/workflow-mode-matrix.test.ts`, `test/autoplan-implementation-readiness.test.ts` | Covered |
| No-UI design phase is skipped | No design identity exists, so the skip neither creates evidence nor invalidates a later engineering review | `test/workflow-mode-matrix.test.ts`, `test/plan-design-review-autoplan.test.ts` | Covered |
| The invalidated engineering phase reruns last | It captures the current design identity and restores current ordering evidence | `test/workflow-mode-matrix.test.ts` | Covered |

## Implementation gate

| State | Required behavior | Evidence | Status |
|---|---|---|---|
| Pipeline with clean plan-eng-review | Read full plan and optional embedded CASE, then execute TDD | `test/skill-e2e-pipeline-gates.test.ts` | Covered |
| Pipeline with issues-found plan-eng-review | Stop before production code and require plan-eng-review/Autoplan to resolve the findings | `test/skill-e2e-pipeline-gates.test.ts` | Covered |
| Pipeline missing plan-eng-review | Warn clearly and recommend plan-eng-review/Autoplan; explicit current-run authorization may continue without fabricating review evidence, while headless execution without authorization stops | `test/skill-e2e-pipeline-gates.test.ts`, `test/workflow-mode-matrix.test.ts` | Covered |
| Pipeline design identity newer than plan-eng-review | Stop before code and require plan-eng-review/Autoplan again; the current engineering evidence does not cover the selected design identity | `test/plan-design-review-consumption.test.ts`, `test/workflow-mode-matrix.test.ts` | Covered |
| Pipeline direction review newer than plan-eng-review | Stop before code and require plan-eng-review/Autoplan again; ordering mismatch cannot be waived | `test/autoplan-implementation-readiness.test.ts`, `test/workflow-mode-matrix.test.ts` | Covered |
| Pipeline CASE missing | Require an explicit decision before continuing; CASE and engineering review are independently recommended preparation | `test/skill-e2e-pipeline-gates.test.ts`, `test/workflow-mode-matrix.test.ts` | Covered |
| Pipeline CASE malformed | Stop; never downgrade a damaged CASE to absent | `test/implement-case-staleness-run.test.ts`, `test/workflow-mode-matrix.test.ts` | Covered |
| Pipeline CASE valid but bound to an older design run | Stop and require plan-case again after the current engineering review | `test/plan-design-review-consumption.test.ts`, `test/workflow-mode-matrix.test.ts` | Covered |
| Pipeline CASE valid and current, or valid with no design run | Continue under the plan and engineering gates | `test/implement-case-staleness-run.test.ts`, `test/workflow-mode-matrix.test.ts` | Covered |
| Standalone | No plan-scoped checks; TDD and checklists still apply | `test/skill-e2e-main-workflows.test.ts:337` | Covered |

## Partial chains

| Chain | Handoff asserted | Evidence | Status |
|---|---|---|---|
| `plan → plan-review` | Direct direction review locates and reads the selected plan | `test/skill-e2e-prerequisite-inline-plan.test.ts`, `test/skill-e2e-plan-review-interruption-recovery.test.ts` | Covered |
| `plan → plan-design-review` | Direct design review freezes the exact selected plan; no-UI stops without artifacts, UI scope publishes one design revision | `test/plan-design-review-contract.test.ts`, `test/skill-e2e-main-workflows.test.ts`, `test/plan-design-review-prose-commands.test.ts` | Covered |
| `plan → plan-eng-review` | Direct engineering review locates and reads the selected plan | `test/skill-e2e-prerequisite-inline-plan.test.ts`, `test/skill-e2e-planning-voice-phases.test.ts` | Covered |
| `plan → plan-review → plan-design-review → plan-eng-review` | The recommended planning order leaves current direction, design, and engineering evidence | `test/workflow-mode-matrix.test.ts`, `test/plan-design-review-autoplan.test.ts` | Covered |
| `plan → plan-design-review → plan-eng-review → implement` | Engineering review records the exact design run and approved mockup IDs that implementation consumes | `test/plan-design-review-consumption.test.ts`, `test/workflow-mode-matrix.test.ts` | Covered |
| `plan → plan-review → plan-eng-review` | Both direct reviews persist independently; plan-review does not create engineering-review evidence | `test/skill-e2e-plan-case-review-combinations.test.ts`, `test/skill-e2e-pipeline-gates.test.ts` | Covered |
| `plan → plan-review → plan-eng-review → plan-case` | Independent plan-case consumes both current review records and publishes CASE in the same living plan | `test/skill-e2e-plan-case-review-combinations.test.ts`, `test/skill-e2e-plan-case-outside-review.test.ts` | Covered |
| `plan → autoplan` | Autoplan locates the plan, runs direction review, conditional design review, and engineering review, persists final approval, and hands off to plan-case without generating CASE | `test/plan-design-review-autoplan.test.ts`, `test/skill-e2e-pipeline-handoffs.test.ts`, `test/skill-e2e-autoplan-chain.test.ts` | Covered |
| `plan → plan-eng-review → implement` | A clean engineering-review record permits implementation; a non-clean record stops for plan-eng-review/Autoplan, while the separately covered missing-record branch requires an explicit current-run decision | `test/skill-e2e-pipeline-gates.test.ts` | Covered |
| `plan → plan-eng-review → implement → review` | Review audits the actual diff against the selected plan and embedded CASE | `test/skill-e2e-pipeline-handoffs.test.ts`, `test/skill-e2e-pipeline-gates.test.ts` | Covered |
| `plan → plan-eng-review → implement → review → ship` | Ship consumes the pipeline review state and retains its own pre-landing review | `test/skill-e2e-pipeline-handoffs.test.ts`, `test/skill-e2e-ship-mode-routing.test.ts` | Covered |
| `implement → review` standalone | Review consumes the diff produced by a prior no-plan implementation run | `test/skill-e2e-pipeline-handoffs.test.ts` | Covered |
| `review → ship` standalone | Ship reads the prior standalone audit as audit-only evidence, not plan clearance | `test/skill-e2e-pipeline-handoffs.test.ts` | Covered |
| `implement → review → ship` standalone | Three fresh runs share one no-plan repository; the diff and audit hand off without fabricating plan or ship records | `test/skill-e2e-pipeline-handoffs.test.ts`, `test/pipeline-handoff-e2e-contract.test.ts` | Covered |

## Valid pause points

| Pause | State that must remain valid | Evidence | Status |
|---|---|---|---|
| Stop after `plan` | One selected living plan exists; no review, CASE, implementation, review, or ship evidence is fabricated | `test/skill-e2e-plan-confirmation-effects.test.ts`, `test/plan-artifact-publication.test.ts` | Covered |
| Stop after `autoplan` | Final planning approval and applicable review rows exist; no CASE or implementation is created | `test/skill-e2e-autoplan-chain.test.ts`, `test/pipeline-handoff-e2e-contract.test.ts` | Covered |
| Stop after `plan-case` | The selected plan owns one validated CASE section; code and later audit stages remain untouched | `test/case-artifact-publication.test.ts`, `test/skill-e2e-plan-case-outside-review.test.ts` | Covered |
| Stop after `implement` | The worktree contains implementation/test changes; no clean code-review or ship record is inferred | `test/skill-e2e-implement-interruption-recovery.test.ts`, `test/pipeline-handoff-e2e-contract.test.ts` | Covered |
| Stop after `review` | Review evidence exists, but no ship action or ship row exists | `test/skill-e2e-pipeline-handoffs.test.ts`, `test/pipeline-handoff-e2e-contract.test.ts` | Covered |

## Shuffled and abandoned flows

| Scenario | Required behavior | Evidence | Status |
|---|---|---|---|
| Any subset or ordering of plan-review, plan-design-review, and plan-eng-review | Missing engineering evidence blocks; later direction/design evidence invalidates earlier engineering evidence; rerunning engineering last restores readiness | `test/workflow-mode-matrix.test.ts` | Covered; all 16 subset/permutation states enumerated |
| Review runs before implementation and there is no diff | Report nothing to review, write no clean review record, and leave state unchanged | `test/skill-e2e-exception-branches.test.ts` | Covered; paid rerun passed on 2026-08-21 |
| A proposed plan is restarted | Abandon the current in-conversation draft and selected direction, return to Phase 2, and publish no final plan | `test/skill-e2e-plan-confirmation-effects.test.ts` | Covered |
| A later separate requirement is created | Read the earlier plan, choose separate-requirement mode, publish a second plan, and preserve the earlier plan byte for byte | `test/skill-e2e-plan-confirmation-effects.test.ts` | Covered; paid rerun passed on 2026-08-21 |
| Multiple credible plans exist | Show every candidate and require an exact choice; never pick newest filename or mtime | `test/plan-selection-policy.test.ts`, `test/skill-e2e-exception-branches.test.ts` | Covered |
| Two selected plans on one branch receive separate design reviews | Each production publication targets only `PLAN_FILE`; publishing or rerunning one leaves the other byte-identical | `test/plan-design-review-prose-commands.test.ts` | Covered |

## Complete chain

| Chain | Contract | Evidence | Status |
|---|---|---|---|
| `plan → autoplan → plan-case → implement → review → ship` | Six independent runs hand off one living plan, direction review, conditional design evidence, engineering approval, embedded CASE, project diff, review clearance, and delivery state | `test/plan-design-review-autoplan.test.ts`, `test/skill-e2e-pipeline-handoffs.test.ts` | Covered |

Autoplan includes plan-review, conditional plan-design-review, plan-eng-review, and the Final Approval Gate. The recommended chain lists plan-case separately because CASE generation is its own required-plan stage. The production first-run guidance states `plan → autoplan → plan-case → implement → review → ship` in `scripts/resolvers/preamble/gen-first-run-guidance.ts`.

## Confirmation behavior

| Workflow | Current behavior | Evidence |
|---|---|---|
| Direct `plan` | The completed in-conversation draft is not published until Accept. Revise updates the draft and re-asks; Restart abandons the draft and selected direction, then returns to Phase 2 without publishing. | `test/skill-e2e-plan-confirmation-effects.test.ts` |
| Direct `plan-review` / `plan-eng-review` | Findings are presented as user decisions before the selected plan is edited. The real-agent format suite reaches each skill's first decision; finding-floor tests verify the resulting accepted/rejected record shape. | `test/skill-e2e-auq-format.test.ts`, `test/skill-e2e-review-finding-floor.test.ts` |
| Direct `plan-design-review` | UI scope is classified first. Board feedback interpretation is confirmed before `approved.json`; each technical design decision is confirmed before it enters the one staged plan revision. An abandoned staged revision never replaces the selected plan. | `test/skill-e2e-auq-invocation.test.ts`, `test/plan-design-review-contract.test.ts`, `test/plan-design-review-prose-commands.test.ts` |
| `autoplan` | Intermediate review questions are auto-decided by the six principles. Premise confirmation and the Phase 4 Final Approval Gate remain user decisions and cannot be silently auto-approved. | `test/autoplan-never-auto-decide.test.ts`, `test/plan-design-review-autoplan.test.ts`, `test/skill-e2e-autoplan-chain.test.ts` |
| `plan-case` | Review-readiness warnings and genuinely unmapped behavior require a decision. Once the CASE survives coverage, outside review, and validation, plan-case publishes it without a second general content-approval question. | `test/skill-e2e-plan-case-review-combinations.test.ts`, `test/skill-e2e-plan-case-outside-review.test.ts` |

The reference is similar where the business actions overlap, but not identical. Its Autoplan auto-decides intermediate questions and surfaces taste/user-challenge decisions at a final gate (`~/.cache/parax-gstack-ref/autoplan/SKILL.md.tmpl:43-47`, `:116-126`). Direct `plan-ceo-review` keeps every scope change as an explicit user opt-in (`~/.cache/parax-gstack-ref/plan-ceo-review/SKILL.md.tmpl:60-68`), while direct `plan-eng-review` asks for the review target before any repository read and stops again on a complexity reduction decision (`~/.cache/parax-gstack-ref/plan-eng-review/SKILL.md.tmpl:40-46`, `:141-149`). Its `office-hours` flow requires user approval for mode, premises, and architectural alternatives before they enter the design document (`~/.cache/parax-gstack-ref/office-hours/SKILL.md.tmpl:95-102`, `:409-452`). The reference has no plan-case business stage, so there is no corresponding CASE-publication confirmation to copy.

## External channels and interruptions

| Scenario | Observable contract | Evidence | Status |
|---|---|---|---|
| Both planning outside channels usable | Standalone Plan Review sends the same latest Plan and applicable Plan Direction to fresh Claude first and Codex second without primary conclusions; other planning phases retain their blind/contextual inputs | `test/skill-e2e-plan-review-interruption-recovery.test.ts`, `test/skill-e2e-planning-voice-phases.test.ts` | Covered |
| One Plan Review outside channel unavailable | Use only the usable result, keep both consensus counts at zero, and never let a missing output confirm an issue | `test/resolver-sections-contract.test.ts`, `test/skill-e2e-plan-review-interruption-recovery.test.ts` | Covered |
| Both Plan Review outside channels unavailable | Show the concrete failures, continue with the completed primary review, and persist no Outside Voice record | `test/resolver-sections-contract.test.ts`, `test/plan-review-voice-runner.test.ts` | Covered |
| Parent and Agent-child response models differ | Fail the paid run based on assistant response models, not request/system labels | `test/helpers/session-runner.ts`, `test/agent-sdk-runner.test.ts`, `test/e2e-harness.test.ts` | Covered |
| Autoplan interrupted and rerun | Incomplete run cannot grant final planning approval; rerun resumes from durable evidence | `test/skill-e2e-autoplan-interruption-recovery.test.ts` | Covered |
| Implement interrupted and rerun | Reads existing diff/tests and resumes at the first unfinished unit | `test/skill-e2e-implement-interruption-recovery.test.ts` | Covered |
| Plan review interrupted and rerun | Incomplete correction is not treated as final; the rerun validates and replaces one plan file once | `test/skill-e2e-plan-review-interruption-recovery.test.ts`, `test/plan-artifact-cli.test.ts` | Covered |
| Design review stops before publication | `replace-mockups` may update the complete staged Plan, but the selected Plan remains byte-identical until `publish-revision` succeeds | `test/plan-design-review-prose-commands.test.ts` | Covered |
| Design review publishes before its ledger write | A later recovery reads the exact plan-bound design evidence and appends only the missing ledger row without touching or duplicating plan content | `test/plan-design-review-prose-commands.test.ts`, `test/plan-design-review-consumption.test.ts` | Covered |
| Design review reruns | The same-plan rerun replaces the one marker and owned Approved Mockups section; it does not append a duplicate section | `test/plan-design-review-prose-commands.test.ts`, `test/plan-design-review-consumption.test.ts` | Covered |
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
| Design evidence has one run marker and an optional Approved Mockups section before Implementation Tasks | `test/plan-design-review-consumption.test.ts`, `test/plan-design-review-prose-commands.test.ts` | Covered |
| Every task JSONL record carries the exact plan basename; Autoplan filters by plan before branch, commit window, phase, and run ID, so an abandoned plan on the same branch cannot contaminate the selected plan | `test/design-task-aggregation.test.ts`, `test/tasks-writer-reader-run.test.ts`, `test/tasks-emit-atomic-run.test.ts` | Covered |
| plan-eng-review and plan-case carry the exact design run IDs they consumed; implementation blocks mismatches | `test/plan-design-review-consumption.test.ts`, `test/review-ledger-schema.test.ts`, `test/workflow-mode-matrix.test.ts` | Covered |
| Implement/review/ship do not mutate plan or CASE | `test/artifact-handoff-guards.test.ts`, `test/pipeline-handoff-e2e-contract.test.ts` | Covered |
| Plan selection and CASE consumption use the typed Plan snapshot; there is no separate CASE artifact or mtime freshness check | Production scan plus migrated contract tests | Covered |

## Persistence mechanics

The approved mechanism is intentionally single-file and append-only:

- New plans, revised plans, CASE, and review reports stage complete content, validate it, then replace one target file once through a unique temporary path. Plan publication uses no file lock.
- The review ledger performs an ordinary JSONL append for every audit event. It has no ship identity deduplication and no `write-once` command.
- Ship rerun safety comes from actual outward state: VERSION, local/remote Git SHA, and an existing PR/MR. A completed rerun appends another ship audit row for the same version and commit.
- There is no multi-file transaction, cross-file rollback, or consistency/recovery protocol between Markdown publication and JSONL audit writes. A later run reads real state and retries only the missing operation.

Evidence: `test/plan-artifact-publication.test.ts`, `test/plan-artifact-cli.test.ts`, `test/plan-design-review-prose-commands.test.ts`, `test/review-log-roundtrip.test.ts`, and `test/skill-e2e-ship-interruption-recovery.test.ts`.

The deterministic layer proves selection, artifact shapes, exact plan/ledger identity, state ordering, stale-evidence branches, and subprocess behavior. Real-agent and LLM-judge tests cover whether a model follows the prose. They are behavioral evidence, not a claim that free string checks can guarantee semantic obedience.
