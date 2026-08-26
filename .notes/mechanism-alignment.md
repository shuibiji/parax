# Final Mechanism Alignment Audit

This audit compares parax with the gstack reference by business action and mechanism, not by file name or brand text. Every conclusion below comes from the current source or executable tests. Atomic publication, transactions, failure recovery, and the review-log write protocol remain explicitly deferred and are not approved by this document.

## 1. Current skill inventory

The current repository has **21** skill templates, not 19. The reference has **55**. The business-action mapping is **15 paired / 6 parax-only / 40 gstack-only**.

### Same name and business action (12)

`autoplan`, `careful`, `codex`, `context-save`, `context-restore`, `freeze`, `learn`, `plan-eng-review`, `plan-tune`, `review`, `ship`, `unfreeze`

### Different name, paired business action (3)

| parax | gstack | Mechanism-level pairing |
|---|---|---|
| `parax-upgrade` | `gstack-upgrade` | Installed-version detection and upgrade workflow |
| `plan-review` | `plan-ceo-review` | Challenge premises, alternatives, scope, and long-term regret; parax removes executive-role framing |
| `plan` | `office-hours` | Produce the primary requirement/design artifact; parax keeps requirement planning and omits startup-advice personas |

### Parax-only business actions (6)

| Skill | Why it is not a gstack gap |
|---|---|
| `implement` | gstack has no implementation phase |
| `tdd` | parax owns test-first implementation discipline |
| `plan-case` | parax owns BDD scenario generation |
| `bdd` | parax owns the CASE shape and quality rules |
| `checklists` | parax uses one technical standard at write time and review time |
| `codegraph` | parax has explicit indexed-code navigation advice and fallback behavior |

The remaining 40 reference-only skills are separate iOS, browser, design, gbrain, QA, deployment, document, and specialist workflows. They are not missing parax mechanisms.

## 2. Skeleton and dynamic generation

The shared mechanism is aligned:

- Source templates are `skills/**/SKILL.md.tmpl` and optional `sections/*.md.tmpl`.
- Resolvers are centrally registered and rendered into templates.
- Claude generation keeps section files; Codex generation inlines carved sections and rewrites cross-skill paths.
- Host configuration declares skipped skills and suppressed resolvers. Codex intentionally skips `codex`, `careful`, `freeze`, and `unfreeze` at `hosts/codex.ts:41`; it suppresses only `REVIEW_ADVERSARIAL_STEP` at `hosts/codex.ts:50`.
- Current generation produces 21 Claude skills plus 10 sections, and 17 Codex skills. `test/resolver-render-matrix.test.ts:45` exercises every template on both hosts; `test/host-suppression.test.ts` and `test/host-machinery.test.ts` cover host-specific behavior.

Parax intentionally has two preamble tiers rather than gstack's four because parax places evidence discipline in its first tier and does not own gstack's repository-mode business. This is a documented mechanism difference, not missing behavior.

## 3. Plan selection and direct-run contract

All plan consumers use one resolver. Exact named paths win; unreadable named paths stop; multiple candidates are all shown; no code chooses the first or newest candidate (`scripts/resolvers/gen-plan-selection-policy.ts:38`). A selected plan is read in full and checked for business relevance (`scripts/resolvers/gen-plan-selection-policy.ts:42`).

| Skill | Resolver mode | No-plan behavior |
|---|---|---|
| `autoplan` | `required` | Offer/run `plan`; never fabricate reviews |
| `plan-review` | `required` | Offer/run `plan`; never fabricate a report |
| `plan-eng-review` | `required` | Offer/run `plan`; never fabricate engineering review |
| `plan-case` | `required` | Offer/run `plan`; never fabricate CASE |
| `implement` | `choose` | Explicitly choose pipeline or standalone; never assume |
| `review` | `standalone` | Review the diff without plan-scope clearance |
| `ship` | `standalone` | Run normal delivery without plan-scoped gates |
| `codex` | `skip` | Review remains valid without a plan |

The resolver-mode declarations are in the corresponding templates, including `skills/plan-case/SKILL.md.tmpl:40`, `skills/implement/SKILL.md.tmpl:67`, `skills/review/SKILL.md.tmpl:74`, and `skills/ship/SKILL.md.tmpl:55`.

## 4. Main workflow contract

The recommended path is exactly:

```text
plan → autoplan → plan-case → implement → review → ship
```

The shared first-run guidance states this in `scripts/resolvers/preamble/gen-first-run-guidance.ts`. `plan` hands off to Autoplan, Autoplan runs both planning reviews in strict serial order and stops after the Final Approval Gate, then `plan-case` independently turns the reviewed plan into BDD development scenarios. `test/autoplan-implementation-readiness.test.ts` guards that Autoplan neither loads nor records plan-case and hands off to `/plan-case`.

Without Autoplan, the supported partial path is:

```text
plan → one or more direct plan reviews → plan-case → implement → review → ship
```

Review order and review-state combinations are exercised by `test/skill-e2e-plan-case-review-combinations.test.ts:81-127`, including no reviews, each review alone, both reviews, reverse order, unresolved engineering findings, and accepted engineering risk.

Pipeline implementation requires that `plan-eng-review` has actually run. A clean or durably risk-accepted record proceeds. An issues-found record without durable acceptance warns and may continue only with explicit current-run acceptance; a missing record remains a hard stop. `plan-review` cannot substitute for the engineering pass. These branches are covered by `test/autoplan-implementation-readiness.test.ts` and `test/skill-e2e-pipeline-gates.test.ts`.

Standalone behavior is real, not prose-only:

- Standalone implement applies TDD and checklists in `test/skill-e2e-main-workflows.test.ts`.
- Standalone review audits the diff without claiming plan or CASE acceptance in `test/skill-e2e-main-workflows.test.ts` and `test/skill-e2e-review-dual-voice.test.ts`; an empty diff stops without a fake record in `test/skill-e2e-exception-branches.test.ts`.
- Standalone ship classifies no-plan mode without fabricating plan completion or outward actions in `test/skill-e2e-ship-mode-routing.test.ts`.
- The three-run standalone implement/review/ship handoff and complete six-stage pipeline both run in `test/skill-e2e-pipeline-handoffs.test.ts`.

## 5. Logical artifact contract

The accepted logical contract is consistent across current producers and consumers:

1. Each requirement has one selected timestamped plan Markdown file.
2. The filename's branch segment is origin provenance, not ownership.
3. The plan is the primary requirement.
4. Standalone planning reviews replace one `## PARAX REVIEW REPORT` section.
5. `plan-case` replaces one terminal `## PARAX CASE REPORT` in the same plan (`skills/plan-case/SKILL.md.tmpl:30`).
6. When both generated sections exist, REVIEW precedes terminal CASE.
7. CASE is flat `### S<n>` plus Given/When/Then; nested real `##` sections are invalid.
8. `implement`, `review`, and `ship` read plan/CASE but never edit them. Review states this directly at `skills/review/SKILL.md.tmpl:397`.
9. No plan IDs, CASE IDs, content hashes, fingerprint freshness, separate CASE Markdown artifact, or CASE mtime freshness remains in production prose or code.

`lib/plan-artifact.ts`, `bin/parax-plan-artifact.ts`, and `bin/parax-case-validate.ts` implement the current logical section parser and validator. Their atomicity, locking, replacement protocol, and recovery behavior are frozen pending a later decision.

Review-log record types and current read/write calls are wired, but their final write ordering, idempotency, recovery, and relationship to Markdown publication are also deferred. This audit does not label those mechanics correct or final.

## 6. Role-free review behavior

Parax keeps independent checks and evidence but removes gstack's person-role framing. The optional plan section is now `## Independent Review Evidence`, and conflicts are described as technical claims plus evidence (`scripts/resolvers/gen-outside-voice.ts:47`, `scripts/resolvers/gen-outside-voice.ts:76`).

`test/no-persona-workflow.test.ts:37` guards the registered role and perspective literals across source templates, resolver output, Claude products, and Codex products. Review fan-out is expressed through technical dimensions and checklists, not an executive persona or review army.

Planning and code-review dual voices now use the same intentional context asymmetry as gstack rather
than a same-input experiment. The foreground Claude subagent receives the complete base artifact and
phase dimensions without conclusions; contextual Codex receives a byte-identical marked base block
plus primary/prior findings (`scripts/resolvers/gen-planning-voice-protocol.ts:139-160`,
`scripts/resolvers/gen-review-adversarial-step.ts:147-148`). Both usable returns are required before
synthesis, and the table labels the differing contexts (`scripts/resolvers/gen-planning-voice-protocol.ts:173-186`,
`scripts/resolvers/gen-review-adversarial-step.ts:234`). Synthetic transcript checks compare the exact
common-base blocks and prove blind return → contextual write → Codex ordering
(`test/helpers/autoplan-dual-voice.ts:251-312`).

## 7. Auxiliary producer/consumer wiring

| Skill or artifact | Producer | Consumer / observable effect |
|---|---|---|
| BDD rules | `bdd` | `plan-case`; validated by `test/bdd-format-contract.test.ts` |
| TDD rules | `tdd` | `implement`; paid behavior in `test/skill-e2e-tdd-branches.test.ts` |
| Domain checklists | `checklists` | `implement` and `review`; paid behavior in `test/skill-e2e-checklist-consumption.test.ts` |
| Freeze boundary | `freeze` | Claude PreToolUse hook; `unfreeze` clears it; `test/freeze-hook.test.ts` |
| Careful boundary | `careful` | Claude hook warning/deny behavior; `test/careful-hook.test.ts` and `test/skill-e2e-careful-activation.test.ts` |
| Context checkpoint | `context-save` | `context-restore`; round-trip, branch filtering, title selection, and no-auto-execute behavior in `test/skill-e2e-context-checkpoint.test.ts:51-269` |
| Learning records | `learn` | Templates carrying `PRIOR_LEARNINGS`; real application in `test/skill-e2e-learning-consumption.test.ts` |
| Question preferences | `plan-tune` | AskUserQuestion resolution; installed flow in `test/skill-e2e-plan-tune-installed-chain.test.ts` |
| Codegraph probe/advice | `codegraph` and resolver | Planning/implementation/review consumers; `test/codegraph-advisory-contract.test.ts` and `test/skill-e2e-codegraph-success.test.ts` |
| Upgrade state | `parax-upgrade` and preamble check | Installed runtime repair/update path; `test/upgrade-check.test.ts`, `test/upgrade-identity-run.test.ts`, `test/upgrade-install-repair.test.ts` |
| External review adapter | `codex` | Planning and diff review paths; `test/skill-e2e-codex-real.test.ts`, `test/skill-e2e-codex-planning-host.test.ts`, `test/skill-e2e-codex-continuity.test.ts` |

No auxiliary artifact in this table is producer-only.

## 8. Verification methods aligned by test type

Parax uses the same layers as the reference:

1. Static literal and structural guards.
2. Mutation tests that prove guards fire.
3. Completeness/meta guards that discover new consumers automatically.
4. Bash and `bun -e` extracted from generated prose and executed unchanged.
5. Synthetic transcripts, JSONL, hook payloads, and SDK stubs fed into production logic.
6. Per-skill and total-corpus budget regression.
7. LLM judges only for semantic questions the first six layers cannot decide.
8. Paid real-agent E2E for actual behavior, direct runs, handoffs, interruptions, and external voices.

Paid model calls now inherit the current Claude Code/CC Switch route unless `PARAX_EVALS_MODEL` is explicitly set. The CLI omits `--model` at `test/helpers/session-runner.ts:244`; the LLM judge forwards only its optional override at `test/helpers/llm-judge.ts:199`. Parent and child assistant response models are checked from response events, not system/request labels. Regression coverage is in `test/model-inheritance.test.ts:52-66`.

## 9. Current conclusion

The current business flow, skeleton, dynamic generation, logical plan/CASE structure, direct modes, partial chains, complete chain, and auxiliary wiring are aligned with the requested parax contract. The audit found and fixed three concrete drift points:

- the audit inventory still said 19 skills although the source has 21;
- the LLM judge hard-coded a concrete Claude model instead of inheriting CC Switch;
- plan evidence still used gstack-style perspective terminology.

No additional accepted business/mechanism gap remains in the audited scope. Final no-eval verification
passed on 2026-08-21 with 2714 pass, 167 skip, and 0 fail across 2881 tests in 253 files. Typecheck,
lint, Claude and Codex dry-runs, skill health, and 34 corpus/directory budget tests also passed.
Exact paid reruns on the inherited `gpt-5.6-sol` route passed for no-diff review, explicit current-run
engineering-risk acceptance, plan-case warning continuation, later separate-plan publication, the
three-run standalone handoff, and plan-falsification dual voices. The plan-falsification run retained
one exact common-base block, blind-context exclusion, contextual inclusion, blind-return →
contextual-write → Codex ordering, and an unchanged Codex credential mtime. Atomic/transaction/recovery
mechanics and the review-log protocol remain blocked on a separate user decision.
