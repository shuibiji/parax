# Workflow Acceptance Matrix

This matrix records direct, partial-chain, complete-chain and persistence contracts. `Covered` identifies an observing test, not a record that it ran in this verification. `Contract only` identifies generated instructions without a corresponding observed workflow; `Gap` names the missing evidence. Evidence from the 82 locked `test/skill-e2e-*.test.ts` files reflects pre-migration paid fixtures. These fixtures await migration and verification in the dedicated paid-test phase.

## Direct invocation

| Invocation | Observable contract | Evidence | Status |
|---|---|---|---|
| `plan` | Accept publishes the complete formal Plan; Revise re-asks; Restart returns to requirement discovery without publication. An accepted revision preserves the previous Plan. | `test/skill-e2e-plan-confirmation-effects.test.ts` | Covered |
| `autoplan` with a plan | Runs Plan Review, applicable Design Review, inline Plan Case, then Engineering. Engineering receives the actual reviewed CASE; the approved Plan and phase tasks are handed to implementation. | `test/skill-e2e-pipeline-handoffs.test.ts`, `test/autoplan-implementation-readiness.test.ts` | Covered for Plan, CASE and ledger; phase-task publication and consumption in this chain are contract only. |
| `plan-review` with a plan | Reviews premises/direction and updates the selected plan/report | `test/skill-e2e-plan-review-interruption-recovery.test.ts` | Covered |
| `plan-design-review` with a plan | Classifies UI scope; no-UI exits without design side effects, while UI scope loads all seven technical passes and publishes one plan-bound design revision | `test/plan-design-review-contract.test.ts`, `test/skill-e2e-main-workflows.test.ts`, `test/plan-design-review-prose-commands.test.ts` | Covered |
| `plan-eng-review` with a plan | Reviews implementation architecture/errors/tests and writes engineering plan substance | `test/skill-e2e-planning-voice-phases.test.ts`, `test/skill-e2e-review-finding-floor.test.ts` | Covered |
| `plan-case-review` with a plan | Reads BDD, saves the complete independent CASE beside the same formal Plan before outside review, and validates the result against that Plan. | `test/skill-e2e-plan-case-review-combinations.test.ts`, `test/artifact-handoff-guards.test.ts` | Covered |
| `case-review` | Reviews an existing independent CASE; the report-only scenario identifies a reversed payment outcome and leaves the Plan and CASE records in `index.db` unchanged. | `test/skill-e2e-case-review.test.ts` | Gap: The locked paid E2E test still reads Plan and CASE references as file paths and awaits SQLite fixture migration. |
| Required-plan skill without a plan | Autoplan, Plan Case and Engineering offer to run Plan or stop; standalone Plan Review and Design Review stop and recommend Plan. | `test/workflow-mode-matrix.test.ts`, `test/skill-e2e-prerequisite-inline-plan.test.ts`, `test/skill-e2e-exception-branches.test.ts` | Covered |
| `implement` standalone | Reads TDD and checklist instructions, changes the addition source, and passes the fixture suite | `test/skill-e2e-main-workflows.test.ts`, `test/skill-e2e-implement-interruption-recovery.test.ts` | Covered |
| `review` standalone | Reviews the effective diff without claiming plan-scope clearance; an empty branch/worktree diff reports nothing to review and writes no fake clean record | `test/skill-e2e-main-workflows.test.ts`, `test/skill-e2e-review-dual-voice.test.ts`, `test/skill-e2e-exception-branches.test.ts` | Covered |
| `ship` standalone | Performs ordinary pre-landing review and delivery while skipping plan-scoped checks | `test/skill-e2e-ship-mode-routing.test.ts`, `test/skill-e2e-ship-outward.test.ts` | Covered |

## Auxiliary and direct Skill coverage

The full product installs 29 Claude Skills, 29 Codex Skills and 29 Antigravity Skills. All three hosts include the `codex` Skill for explicit external review. The following rows distinguish direct workflows from consumed rule packs and Hook switches.

| Skill family | Observable contract | Evidence | Status |
|---|---|---|---|
| `design-consultation` and `design-shotgun` | Direct-run coverage is tracked in their own model test files | `test/skill-e2e-design-consultation.test.ts`, `test/skill-e2e-design-shotgun.test.ts` | Covered |
| `design-html` and `design-review` | Exact input, generation, real framework compilation and browser preview, page observation, browser audit, baseline scoring, independent source checks, single-issue fixes and report publication have separate test boundaries; each capture identifies its prepared input and actual execution; the contract requires bounded responsibilities, not one uninterrupted full run | `test/skill-e2e-design-html.test.ts`, `test/skill-e2e-design-html-preview.test.ts`, `test/design-html-framework-browser.test.ts`, `test/skill-e2e-design-html-finalized.test.ts`, `test/skill-e2e-design-review.test.ts`, `test/skill-e2e-design-review-observation.test.ts`, `test/skill-e2e-design-review-audit.test.ts`, `test/skill-e2e-design-review-baseline.test.ts`, `test/skill-e2e-design-review-source.test.ts`, `test/skill-e2e-design-review-fix.test.ts`, `test/design-report.test.ts`, `test/skill-e2e-design-review-handoff.test.ts` | Covered |
| `browse` | Claude and Codex execute the generated status command without opening a page. The generated instructions describe page selection, screenshots and human handoff. | `test/browse-skill-contract.test.ts` | Covered by free CLI execution and static checks; AGY execution and model behavior are untested here |
| `qa` and `qa-only`, with and without a Plan | QA may repair only reproduced failures; QA-only reports executable evidence without changing the checkout | `test/skill-e2e-qa.test.ts`, `test/qa-execution.test.ts` | Covered |
| `context-save` and `context-restore` | A checkpoint is written in one workspace and restored from another without changing the original repository | `test/skill-e2e-context-checkpoint.test.ts`, `test/context-checkpoint-flow.test.ts` | Covered |
| `config` | The Claude and Codex command forms read five public options, preserve direct access to all six keys and execute the project writer only in a worktree. Model cases check that all five values and sources plus the effective branch policy are visible before the first question; only an answered change writes. | `test/config-skill-contract.test.ts`, `test/skill-e2e-config.test.ts`, `test/skill-e2e-codex-real.test.ts` | Covered by free CLI execution and static host instructions; Claude gate (save, cancel, unanswered text) and Codex periodic (installed invocation, pending in a writable workspace) unrun. |
| `learn` and `upgrade` | Direct runs consume their production CLIs; controlled missing, disabled, and read-only branches do not invent success or perform outward work | `test/skill-e2e-support-workflows.test.ts`, `test/skill-e2e-upgrade.test.ts` | Covered by the listed suites; paid scenarios were not run in this verification. |
| `codex` | `/parax:codex` and `/parax-codex` default to Codex; `$parax-codex` defaults to Claude. An unavailable target stops the request without trying a third provider. Claude reads the chosen section, Codex reads the inline document and AGY reads every linked part in order. Only the selected mode runs. | `test/agent-cli.test.ts`, `test/agy-generation.test.ts`, `notes/codex-doc.md` | Covered for adapter selection, per-agent continuity and AGY packaging; mode execution on every host is contract only. |
| `codex` authentication and continuity | A missing-auth probe stops cleanly; authenticated direct and contextual runs go through the ParaX adapter and preserve its exact result | `test/skill-e2e-support-workflows.test.ts`, `test/skill-e2e-codex-real.test.ts`, `test/skill-e2e-codex-continuity.test.ts` | Covered |
| `bdd`, `checklists`, and `tdd` | These rule packs are consumed by plan-case-review, implement, review, and QA; TDD also has direct red/green and infeasible-branch runs | `test/skill-e2e-plan-case-outside-review.test.ts`, `test/skill-e2e-checklist-consumption.test.ts`, `test/skill-e2e-tdd-branches.test.ts`, `test/skill-e2e-bdd.test.ts`, `test/skill-e2e-tdd-entry.test.ts`, `test/skill-e2e-checklists-entry.test.ts` | Covered |
| `careful`, `freeze`, and `unfreeze` | These Skills activate or remove deterministic Hook state; the actual write/destructive boundary is judged by the Hook, not by model prose | `test/freeze-hook.test.ts`, `test/freeze-setup-run.test.ts`, `test/codex-safety-hook.test.ts`, `test/skill-e2e-careful-activation.test.ts`, `test/skill-e2e-codex-real.test.ts`, `test/careful-hook.test.ts`, `test/careful-prose-hook-parity.test.ts` | Covered |

## Host installation, naming, and recovery

| Scenario | Observable contract | Evidence | Status |
|---|---|---|---|
| Claude discovery | Setup exposes one `parax@skills-dir` plugin with 29 unprefixed internal names, seven Hook events, and no flat duplicate registrations | `test/claude-local-plugin.test.ts`, `test/release-install-setup.test.ts` | Covered |
| Codex discovery and Repeated Setup | Four Setup runs expose 29 unique `$parax-*` links, including `$parax-codex`, and nine Hook commands across eight events. Doctor checks registration; users review trust in `/hooks`. | `test/release-install-codex.test.ts`, `test/skill-e2e-codex-real.test.ts` | Covered |
| Antigravity discovery and routing | `--host agy` installs 29 `/parax-<name>` Skills, four native Hook groups and one `rules/AGENTS.md` under `~/.gemini/config/plugins/parax/`. Final paths precede chunking. Setup preserves disablement and leaves `GEMINI.md` alone. | `test/agy-generation.test.ts`, `test/agy-lifecycle.test.ts` | Covered |
| Host selection | `--host auto` selects installed CLIs and fails if none is present. `--host both` selects Claude and Codex; `--host all` includes Antigravity. `uninstall --host agy` removes only the managed AGY integration. | `test/source-install-setup.test.ts`, `test/setup-host-tui.test.ts`, `test/setup-cli-profiles.test.ts`, `test/agy-lifecycle.test.ts` | Covered |
| Antigravity safety Hooks | Careful denies HIGH and uses `force_ask` for each MEDIUM command. Freeze checks write and edit targets. | `test/agy-hooks.test.ts` | Covered |
| Question fallback | Codex `PostToolUse` handles empty or missing answers from `request_user_input`; hard tool failures stay with the Skill. AGY `ask_question` preserves answers and cancellation and replaces errors or skipped answers. | `test/codex-question-fallback-hook.test.ts`, `test/agy-hooks.test.ts` | Covered for delivered Hook payloads |
| Codex recovery | Transient failures in an active ParaX main turn produce diagnostics without background resumes. Retries and terminal events clear them. `parax recovery --host codex` supports `status` and `cancel`; Claude stays the default. | `test/codex-recovery-hook.test.ts`, `test/agy-lifecycle.test.ts` | Covered |
| Antigravity recovery | With recovery enabled, `Stop` can continue a transient error once in an active ParaX main turn, never a child, pending question or active continuation. `SessionStart` prunes stale session state. | `test/agy-hooks.test.ts` | Covered |
| Claude and Codex safety Hooks | Installed Hooks preserve foreign entries, reject unsafe actions at the production boundary, and do not rely on a model claim that a command ran | `test/release-install-uninstall.test.ts`, `test/codex-safety-hook.test.ts`, `test/skill-e2e-codex-real.test.ts` | Covered |
| Claude StopFailure recovery, deterministic branches | Retry allowlist, permission modes, duplicate failures, three-attempt limit, user takeover, runtime disable, launch failure, timeout termination, Doctor, Setup, and Uninstall all run against production code with fake Claude processes | `test/claude-recovery-state.test.ts`, `test/claude-recovery-hook.test.ts`, `test/claude-recovery-lifecycle.test.ts` | Covered |
| Manual StopFailure injection into a real Claude session | A paid run creates one real session, arms `/parax:implement`, sends a production `server_error` Hook payload, then proves the detached worker resumes the same session and the recovered reply lands in that transcript | `test/skill-e2e-claude-recovery.test.ts` | Covered |
| Native provider failure emission | The paid recovery test does not corrupt the configured route or expose credentials just to force an API failure. Manual injection proves the recovery half after `StopFailure`; Claude Code's native event emission remains an upstream boundary. | Claude Code Hook contract | Not forced |
| `Waiting for API response` or a hard hang without `StopFailure` | Waiting text alone does nothing. A hang that never emits `StopFailure` cannot start recovery. | `README.md`, `README.zh-CN.md` | Unsupported by this Hook |

## Planning review and CASE combinations

| Selected-plan state | Required behavior | Evidence | Status |
|---|---|---|---|
| No earlier Engineering | A missing Engineering review is normal. Case prepares and saves the actual CASE before outside review. | `test/skill-e2e-plan-case-review-combinations.test.ts` | Covered |
| Only Plan Review, only Engineering, both, or either rerun | Use relevant history for the exact Plan and investigate real unresolved decisions. Prior reviews and their order do not gate independent Case preparation. | `skills/plan-case-review/SKILL.md.tmpl` | Gap: the paid combinations test observes the no-earlier-Engineering scenario, not each history permutation. |

Review order is evidence to investigate alongside the current Plan and actual findings. The maintained tests distinguish these cases:

| Review state | Required behavior | Evidence | Status |
|---|---|---|---|
| Engineering review absent | Without authorization, recommend Engineering and leave the source and tests unchanged. With explicit current-run authorization, the scenario observes a successful CASE validator command, a TDD Skill read and an empty ledger. It does not check the validator argument. | `test/skill-e2e-pipeline-gates.test.ts` | Covered to TDD intake; final handoff disclosure is untested here. |
| Clean Engineering record | The gate scenario observes the selected Plan snapshot and a successful ledger read without asserting their order relative to edits; the generated rules also call for assessing commits since review and current substance. | `test/workflow-mode-matrix.test.ts`, `test/skill-e2e-pipeline-gates.test.ts` | Covered for Plan and ledger reads; assessing intervening changes is a generated instruction. |
| Engineering evidence and later design or direction changes | Investigate affected semantics. A newer review timestamp alone is not evidence that the Plan changed. | `test/workflow-mode-matrix.test.ts` | Contract only: generated gate instructions; no exhaustive ordering execution. |
| No-UI design phase | Skip visual review; preserve or update applicable existing references without creating a design run. | `test/workflow-mode-matrix.test.ts`, `test/skill-e2e-autoplan-chain.test.ts` | Covered |

## Implementation gate

| State | Required behavior | Evidence | Status |
|---|---|---|---|
| Pipeline with clean plan-eng-review | Observe a Plan snapshot, a ledger read, and a successful CASE validator command. Call the delivered `multiply(3, 4)` and expect `12`. Run the delivered suite with both the correct and an incorrect multiplication result. | `test/skill-e2e-pipeline-gates.test.ts` | Gap: the test checks that the suite passes with the delivered implementation and fails with the incorrect result. It does not bind the CASE validator argument, order the reads before the edit, or observe the original TDD red/green cycle. |
| Pipeline with `issues_open` plan-eng-review | Stop before production code and require Engineering to resolve the findings | `test/skill-e2e-pipeline-gates.test.ts` | Covered |
| Pipeline missing plan-eng-review | Recommend Engineering when authorization is absent. With current-run authorization, enter TDD intake with the ledger still empty; the scenario stops before code changes. | `test/skill-e2e-pipeline-gates.test.ts`, `test/workflow-mode-matrix.test.ts` | Covered |
| Pipeline design or direction changes after engineering | Recheck affected constraints, CASE and design against the selected requirement. Stop affected work on actual conflict; do not infer staleness from timestamp order. | `test/workflow-mode-matrix.test.ts` | Contract only: exact inputs and outcomes vary with the changed requirement. |
| Pipeline CASE missing | Honor an existing Case-first choice. Otherwise authorized implementation with its other prerequisites satisfied uses classic TDD against the full Plan. | `test/workflow-mode-matrix.test.ts`, `test/skill-e2e-pipeline-gates.test.ts` | Contract only: the Case-first scenario is exercised; the generated rules also specify the independent no-choice branch. |
| Pipeline CASE malformed | Stop; never downgrade a damaged CASE to absent | `test/implement-case-staleness-run.test.ts`, `test/workflow-mode-matrix.test.ts` | Covered |
| Pipeline CASE conflicts with an approved image | Validate against all approved image paths from the actual Plan. Report the real mismatch and stop affected work; an old run ID alone is not the gate. | `test/case-visual-target.test.ts`, `test/workflow-mode-matrix.test.ts` | Covered |
| Pipeline CASE corrected at the same path | Re-read the complete CASE and revalidate against the selected Plan even when the link did not change. | `test/implement-case-staleness-run.test.ts` | Covered |
| Standalone | Read the TDD and checklist Skills and pass the addition fixture suite | `test/skill-e2e-main-workflows.test.ts` | Covered |

## Partial chains

| Chain | Handoff asserted | Evidence | Status |
|---|---|---|---|
| `plan → plan-review` | Direct direction review locates and reads the selected plan | `test/skill-e2e-prerequisite-inline-plan.test.ts`, `test/skill-e2e-plan-review-interruption-recovery.test.ts` | Covered |
| `plan → plan-design-review` | Direct design review freezes the exact selected plan; no-UI stops without artifacts, UI scope publishes one design revision | `test/plan-design-review-contract.test.ts`, `test/skill-e2e-main-workflows.test.ts`, `test/plan-design-review-prose-commands.test.ts` | Covered |
| `plan → plan-eng-review` | Direct engineering review locates and reads the selected plan | `test/skill-e2e-prerequisite-inline-plan.test.ts`, `test/skill-e2e-planning-voice-phases.test.ts` | Covered |
| `plan → plan-review → plan-design-review → plan-case-review → plan-eng-review` | The recommended manual order includes applicable Design and optional Case before Engineering; standalone invocation remains available. | `notes/plan-doc.md`, `test/plan-discovery.test.ts` | Gap: selection is tested; no cited uninterrupted full manual-chain execution. |
| `plan → plan-design-review → plan-eng-review → implement` | PDR publishes approved mockups in the selected Plan. Downstream work consumes current Plan references and applicable CASE. | `test/plan-design-review-consumption.test.ts`, `test/implement-case-staleness-run.test.ts` | Covered by separate tests for records in `index.db` and their downstream consumers |
| `plan → plan-review → plan-eng-review` | The two ledger types bind independently to the same formal Plan. | `test/gen-parax-review-log.test.ts`, `test/pipeline-handoff-chain.test.ts` | Covered at ledger boundaries |
| Independent `plan-case-review` after other reviews | After Autoplan, the standalone rerun reads its existing CASE and can reuse it after validation or publish an update. | `test/skill-e2e-pipeline-handoffs.test.ts` | Covered for the Autoplan-to-standalone handoff. |
| `plan → autoplan` | Selects the Plan, runs inline Case before Engineering, and publishes approved planning evidence. The independent CASE already exists on return. | `test/skill-e2e-pipeline-handoffs.test.ts`, `test/skill-e2e-main-workflows.test.ts` | Covered |
| `plan → plan-eng-review → implement` | A clean engineering-review record permits implementation; an `issues_open` record stops for plan-eng-review/Autoplan, while the separately covered missing-record branch requires an explicit current-run decision | `test/skill-e2e-pipeline-gates.test.ts` | Covered |
| `plan → plan-eng-review → implement → review` | Review validates the selected Plan and CASE. The math fixture implements both cases, tests only S2, and changes `README.md` outside scope. | `test/skill-e2e-pipeline-handoffs.test.ts`, `test/skill-e2e-pipeline-gates.test.ts` | Covered: the tests check that the ledger marks both cases implemented, S1 unasserted and S2 asserted, and that the report identifies `README.md` as outside scope. |
| `plan → plan-eng-review → implement → review → ship` | Ship consumes the pipeline review state and retains its own pre-landing review | `test/skill-e2e-pipeline-handoffs.test.ts`, `test/skill-e2e-ship-mode-routing.test.ts` | Covered |
| `implement → review` standalone | Review consumes the diff produced by a prior no-plan implementation run | `test/skill-e2e-pipeline-handoffs.test.ts` | Covered |
| `review → ship` standalone | Ship reads the prior standalone audit as audit-only evidence, not plan clearance | `test/skill-e2e-pipeline-handoffs.test.ts` | Covered |
| `implement → review → ship` standalone | Three fresh runs share one no-plan repository; the diff and audit hand off without fabricating plan or ship records | `test/skill-e2e-pipeline-handoffs.test.ts`, `test/pipeline-handoff-e2e-contract.test.ts` | Covered |

## Valid pause points

| Pause | State that must remain valid | Evidence | Status |
|---|---|---|---|
| Stop after `plan` | One selected living plan exists; no review, CASE, implementation, review, or ship evidence is fabricated | `test/skill-e2e-plan-confirmation-effects.test.ts`, `test/plan-artifact-publication.test.ts` | Covered |
| Stop after `autoplan` | Applicable approved reviews and phase tasks belong to the selected Plan; its reviewed CASE exists. No implementation or delivery is inferred. | `test/skill-e2e-pipeline-handoffs.test.ts`, `test/autoplan-implementation-readiness.test.ts` | Covered for Plan, CASE and ledger; phase-task publication and consumption in this chain are contract only. |
| Stop after `plan-case-review` | The selected plan has one validated independent CASE; code and later audit stages remain untouched | `test/case-artifact-publication.test.ts`, `test/skill-e2e-plan-case-outside-review.test.ts` | Covered |
| Stop after `implement` | The worktree contains implementation/test changes; no clean code-review or ship record is inferred | `test/skill-e2e-implement-interruption-recovery.test.ts`, `test/pipeline-handoff-e2e-contract.test.ts` | Covered |
| Stop after `review` | Review evidence exists, but no ship action or ship row exists | `test/skill-e2e-pipeline-handoffs.test.ts`, `test/pipeline-handoff-e2e-contract.test.ts` | Covered |

## Shuffled and abandoned flows

| Scenario | Required behavior | Evidence | Status |
|---|---|---|---|
| Shuffled or partial planning reviews | Inspect exact Plan identity, current substance, unresolved findings and prior authorization. Later timestamps alone do not invalidate a review. | `test/workflow-mode-matrix.test.ts`, `test/skill-e2e-pipeline-gates.test.ts` | Gap: individual gates are exercised; no exhaustive subset/permutation test. |
| Review runs before implementation and there is no diff | Report nothing to review, write no clean review record, and leave state unchanged | `test/skill-e2e-exception-branches.test.ts` | Covered; paid rerun passed on 2026-08-21 |
| A proposed plan is restarted | Abandon the current in-conversation draft and selected direction, return to requirement discovery, and publish no final plan | `test/skill-e2e-plan-confirmation-effects.test.ts` | Covered |
| An existing Plan is revised | Accept the revision, publish its distinct path with `Supersedes`, and preserve the earlier Plan. | `test/skill-e2e-plan-confirmation-effects.test.ts` | Covered |
| Multiple credible plans exist | Explicit and carried Plan references retain their identity. Default selection prefers the current branch and falls back to the whole project. Within that set, sort by `updated_at DESC, plan_key DESC`. Listing, rejection or an older-Plan request shows candidates for a choice. | `test/gen-plan-selection-policy.test.ts`, `test/plan-discovery.test.ts` | Covered |
| Two Plans on one branch | Publishing approved mockups targets the selected Plan and leaves the other byte-identical | `test/plan-design-review-prose-commands.test.ts` | Covered |

## Complete chain

| Chain | Contract | Evidence | Status |
|---|---|---|---|
| `plan → autoplan → implement → review → ship` | The normal handoff includes the independent CASE produced inside Autoplan. Available observations cover Plan to Autoplan, Implement to Review, and Review to Ship readiness. | `test/skill-e2e-pipeline-handoffs.test.ts` | Gap: the six-agent scenario includes an extra standalone Case pass and stops before delivery; it does not execute this exact five-stage path to delivery. |
| Additional standalone Case review in a pipeline | The six-agent scenario reopens the CASE that Autoplan already produced, then hands it to implementation and review; Ship stops at its pre-publication clearance. | `test/skill-e2e-pipeline-handoffs.test.ts` | Covered to the pre-publication stop |

The recommended workflow is `plan → autoplan → implement → review → ship`. Use `/case-review` for an optional second review of an existing CASE.

## Confirmation behavior

| Workflow | Current behavior | Evidence |
|---|---|---|
| Direct `plan` | The completed in-conversation draft is not published until Accept. Revise updates the draft and re-asks; Restart abandons the draft and selected direction, then returns to requirement discovery without publishing. | `test/skill-e2e-plan-confirmation-effects.test.ts` |
| Direct `plan-review` / `plan-eng-review` | Findings are presented as user decisions before the selected plan is edited. The real-agent format suite reaches each skill's first decision; finding-floor tests verify the resulting accepted/rejected record shape. | `test/skill-e2e-auq-format.test.ts`, `test/skill-e2e-review-finding-floor.test.ts` |
| Direct `plan-design-review` | UI scope is classified first. Board feedback interpretation is confirmed before the design approval record is written; each technical design decision is confirmed before it enters the one staged plan revision. An abandoned staged revision never replaces the selected plan. | `test/skill-e2e-auq-invocation.test.ts`, `test/plan-design-review-contract.test.ts`, `test/plan-design-review-prose-commands.test.ts` |
| `autoplan` | Intermediate review questions are auto-decided by the six principles. Premise confirmation and the Phase 4 Final Approval Gate remain user decisions and cannot be silently auto-approved. | `test/autoplan-never-auto-decide.test.ts`, `test/plan-design-review-autoplan.test.ts`, `test/skill-e2e-autoplan-chain.test.ts` |
| `plan-case-review` | Review-readiness warnings and genuinely unmapped behavior require a decision. Save the actual CASE before independent review, then save authorized corrections to that same path and strictly read them back. | `test/skill-e2e-plan-case-review-combinations.test.ts`, `test/skill-e2e-plan-case-outside-review.test.ts` |

## External channels and interruptions

| Scenario | Observable contract | Evidence | Status |
|---|---|---|---|
| Standalone Plan and Engineering outside opinion | When enabled, obtain one opinion from the selected external reviewer. On unavailability or failure, use one fresh local subagent with the same evidence. | `test/gen-planning-voice-protocol.test.ts`, `test/plan-case-voice-rules.test.ts` | Covered for generated instructions on all three hosts |
| Autoplan and Plan Case | Run a fresh local blind pass, then a contextual external pass when available. Keep the blind result out of the external prompt. With UI, Autoplan uses the Design Runtime once with parent preflight on every host. Image generation stays with Codex `$imagegen`. | `test/gen-planning-voice-protocol.test.ts`, `test/autoplan-implementation-readiness.test.ts`, `test/gen-design-runtime.test.ts` | Covered at generated instruction and command boundaries |
| Review and Ship | Keep the independent challenge on every host. For a reviewable diff, the structured gate is `skipped` for a non-Codex target or when Pass 3 is not required. If required for Codex, run `codex review --base` only when enabled and available. Record `informational` if disabled, unavailable or failed, and `pass` or `fail` for a completed check. | `test/gen-review-adversarial-step.test.ts`, `test/host-suppression.test.ts`, `test/adversarial-step-resolver.test.ts` | Covered at the generated instruction boundary |
| Planning reviews on Claude | Request one Codex opinion for standalone Plan and Engineering reviews and use a fresh Claude fallback when needed. Autoplan and Plan Case use their own blind and contextual passes. | `test/skill-e2e-plan-review-interruption-recovery.test.ts`, `test/skill-e2e-planning-voice-phases.test.ts`, `test/skill-e2e-plan-case-outside-review.test.ts` | Covered |
| Codex unavailable for standalone Plan Review | Use the single successful fallback and present its actual response. | `test/skill-e2e-plan-review-interruption-recovery.test.ts` | Covered |
| Neither standalone Plan Review outside attempt usable | Disclose concrete failures, continue primary work and omit the Outside Voice row. | `test/gen-planning-voice-protocol.test.ts`, `test/gen-parax-review-log.test.ts` | Contract only: generated protocol and writer coverage; no cited two-failure agent run. |
| Parent and Agent-child response models differ | Fail the paid run based on assistant response models, not request/system labels | `test/helpers/session-runner.ts`, `test/agent-sdk-runner.test.ts`, `test/e2e-harness.test.ts` | Covered |
| Autoplan interrupted and rerun | The interrupted run grants no final approval. The next invocation starts a fresh review without reusing the interrupted review’s conclusions. | `test/skill-e2e-autoplan-interruption-recovery.test.ts` | Covered |
| Implement interrupted and rerun | Reads existing diff/tests and resumes at the first unfinished unit | `test/skill-e2e-implement-interruption-recovery.test.ts` | Covered |
| Stale Plan Review ledger on disk | An incomplete row in `main-reviews.jsonl` leaves the committed review in `parax_reviews` readable. The reader returns one record for the selected Plan. | `test/plan-review-interruption-recovery.test.ts` | Covered at the ledger boundary |
| Design review stops before publication | `replace-mockups` may update the complete staged Plan, but the selected Plan remains byte-identical until `publish-revision` succeeds | `test/plan-design-review-prose-commands.test.ts` | Covered |
| Design review publishes before its ledger write | Resume from delivered Plan and receipts without applying the business revision twice. | `skills/plan-design-review/SKILL.md.tmpl`, `test/plan-design-review-prose-commands.test.ts` | Gap: publication and ledger operations have separate tests; no cited interruption at this exact boundary. |
| Design review reruns | The writer replaces the complete Approved Mockups list while preserving unaffected entries and avoiding duplicates. | `test/plan-design-review-consumption.test.ts` | Covered |
| Review interrupted and rerun | Partial fixes grant no clearance; complete rerun publishes the clean verdict through ordinary append-only audit writes | `test/skill-e2e-review-interruption-recovery.test.ts`, `test/review-log-roundtrip.test.ts` | Covered |
| Ship interrupted and rerun | VERSION, remote SHA, and existing PR state prevent repeated outward actions; each completed invocation appends its own audit row | `test/skill-e2e-ship-interruption-recovery.test.ts`, `test/version-tools.test.ts`, `test/ship-release-bash-run.test.ts`, `test/ship-outward-run.test.ts`, `test/review-log-roundtrip.test.ts` | Covered |
| Runner timeout / early stop | Retain transcript and terminate the descendant process group | `test/session-runner-timeout.test.ts`, `test/session-runner-early-stop.test.ts` | Covered |

## Logical artifact checks

| Contract | Evidence | Status |
|---|---|---|
| Plan is project-level; branch filename segment is provenance, not ownership | `test/gen-plan-selection-policy.test.ts`, `test/plan-selection-prose.test.ts` | Covered |
| Default selection prefers the current branch, then the whole project, ordered by `updated_at DESC, plan_key DESC`; explicit listing requests require a choice | `test/gen-plan-selection-policy.test.ts`, `test/plan-discovery.test.ts` | Covered |
| PARAX REVIEW REPORT stays last in the Plan; a CASE heading embedded in the Plan is invalid | `test/plan-artifact-sections.test.ts`, `test/codex-flow-run.test.ts` | Covered |
| The independent CASE contains flat BDD scenarios, not grouped `##` sections | `test/bdd-format-contract.test.ts`, `test/case-artifact-validation.test.ts` | Covered |
| The approved mockup list is a typed four-column Plan node; review report stays last | `test/plan-design-review-consumption.test.ts` | Covered |
| Each `run_id` groups `parax_phase_tasks` rows for one Plan and phase. Aggregation filters runs by Plan, branch, commit window and applicable phases | `test/phase-task-artifact.test.ts` | Covered |
| Engineering inside Autoplan reads the exact reviewed CASE before proceeding; Implement rechecks the current CASE and its approved image targets | `test/autoplan-implementation-readiness.test.ts`, `test/implement-case-staleness-run.test.ts`, `test/case-visual-target.test.ts` | Covered at separate boundaries |
| Implement/review/ship do not mutate plan or CASE | `test/artifact-handoff-guards.test.ts`, `test/skill-e2e-pipeline-handoffs.test.ts` | Covered |
| Plan selection retains the strict typed snapshot; the CASE reader resolves its separate exact path from that Plan and returns the complete body or reports the specific read failure | `test/implement-case-staleness-run.test.ts`, `test/artifact-handoff-guards.test.ts` | Covered |

## Persistence mechanics

Plan publication, independent CASE publication and append-only review records have separate persistence boundaries:

- The Plan writer allocates `plan_key` and inserts a new `parax_plans` row in one project database transaction. Revisions, including review reports, update the selected Plan. CASE publication writes `parax_cases` separately. Each writer updates the full-text index in the same transaction as its content.
- The review ledger inserts new rows into `parax_reviews` in a SQLite transaction and retains earlier rows. It has no ship identity deduplication and no `write-once` command.
- Ship rerun safety comes from actual outward state: VERSION, local/remote Git SHA, and an existing PR/MR. A completed rerun appends another ship audit row for the same version and commit.
- Plan publication, CASE publication and review logging commit independently. A later failure leaves earlier commits intact. A rerun reads the stored records and retries only the missing operation.

Evidence: `test/plan-artifact-publication.test.ts`, `test/plan-artifact-cli.test.ts`, `test/plan-design-review-prose-commands.test.ts`, `test/review-log-roundtrip.test.ts`, and `test/skill-e2e-ship-interruption-recovery.test.ts`.

The deterministic layer proves selection, artifact shapes, exact plan/ledger identity, state ordering, stale-evidence branches, and subprocess behavior. Real-agent and LLM-judge tests cover whether a model follows the prose. They are behavioral evidence, not a claim that free string checks can guarantee semantic obedience.
