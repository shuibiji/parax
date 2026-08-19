# 21 skills full-dimension inventory — working draft

Legend per cell: **Covered**, **Not applicable**, or **Missing**. “Covered” names both the production contract and the current test that reaches it. This draft records inventory only; it is not an implementation plan.

## Shared build and host layer

- **Covered — discovery/rendering:** all `skills/*/SKILL.md.tmpl` directories are discovered by `scripts/gen-skill-docs.ts`; placeholders resolve through `scripts/resolvers/index.ts`; recursive resolution stops only when stable and unresolved braces fail the build. Claude keeps section Read pointers; Codex inlines section templates (`scripts/resolvers/gen-sections.ts`).
- **Covered — generated-product freshness and completeness:** `test/skill-validation.test.ts`, `test/skill-check-freshness.test.ts`, `test/resolver-sections-contract.test.ts`, `test/host-suppression.test.ts`, and `test/codex-agent-generation.test.ts` discover the current skill/resolver/section sets rather than relying only on a hand list.
- **Covered — Claude/Codex transformation:** Claude retains full frontmatter and skill-scoped hooks; Codex emits 17 prefixed skills with name/description-only frontmatter, `${PARAX_ROOT:-$HOME/.codex/skills/parax}`, `agents/openai.yaml`, host-native agent prose, and explicit single-host downgrade for planning. Codex skips `codex`, `careful`, `freeze`, and `unfreeze`; it suppresses the self-recursive review adversarial resolver. Tests: `test/npm-install-codex.test.ts`, `test/host-suppression.test.ts`, `test/codex-agent-generation.test.ts`, `test/codex-boundary-coverage.test.ts`.
- **Gstack same-type method read:** complete host config/generator/config tests, generated-product golden/freshness tests, section loading tests, and Codex host tests under `/home/wjq/.cache/parax-gstack-ref/test/host-config.test.ts`, `/home/wjq/.cache/parax-gstack-ref/test/gen-skill-docs.test.ts`, and the Codex tests listed below.

## Skill matrix

### 1. plan

- **Covered — production/prose/commands:** `skills/plan/SKILL.md.tmpl` provides investigation, deduplication, falsification, decision, and STOP-Read handoff to `skills/plan/sections/plan-writing.md.tmpl`. The published prepare/publish Bash is extracted and executed by plan writer tests.
- **Covered — artifact lifecycle:** writes one branch-keyed plan under `~/.parax/projects/<slug>/` through `.partial` + same-directory `mv`, guarded by a lock and collision check; the fixed ten-section body is a writing template, not a structural refusal condition. Existing plan revision gets `> Continues:` metadata. Tests cover standard naming, collision, duplicate history, partial files, interrupt-before-rename, rename failure, lock cleanup failure, and reader location.
- **Covered — direct/flow:** real Claude-agent direct run writes and reads the standard artifact; a separate real handoff has `/autoplan` locate that artifact without receiving its path. Missing-plan is not applicable because `/plan` is the producer.
- **Covered — Claude/Codex:** Claude uses outside voices when available; Codex-generated plan visibly degrades to a full single-host review rather than recursively invoking Codex. Generated host shape is tested.
- **Missing — auxiliary effect:** codegraph is observed only on the unavailable/degraded path; prior learnings and question tuning are wired/called but no test proves a distinguishable learning or stored preference changes the resulting plan/decision.
- **Gstack method read:** full plan E2E, plan-format, pro/con substance, output publication, AUQ, and workflow tests including `/home/wjq/.cache/parax-gstack-ref/test/skill-e2e-plan.test.ts` and `/home/wjq/.cache/parax-gstack-ref/test/skill-e2e-plan-format.test.ts`.

### 2. autoplan

- **Covered — production/prose/commands:** orchestrates plan-review → plan-eng-review → plan-case, freezes one located plan path, records phase markers, aggregates findings, and uses the shared planning outside-voice protocol.
- **Covered — artifact lifecycle:** does not create a second plan summary. Before edits it atomically publishes `<branch>-autoplan-restore-<datetime>.md`; interrupted/failed rename leaves only `.partial`, and recovery is tested. It writes three `via:"autoplan"` review-ledger records and the standard case artifact.
- **Covered — direct/required-plan/flow:** real direct chain proves phase order, actual locator use, review ledger records, BDD consumption, case validation, and source-tree immutability. `NO_PLAN` stops with zero business writes. Real dual-voice test requires Claude subagent and production Codex adapter to read one byte-identical shared prompt, in order, before completion.
- **Covered — Claude/Codex:** Claude has outside voices; Codex host runs full single-host reviews with explicit `Cross-model: N/A` and cannot masquerade a second Codex as another model.
- **Missing — auxiliary effect:** prior learning search is wired but no preloaded learning is shown to alter review/case output. Only the first planning phase has real two-voice execution evidence; later phases share the same generated mechanism and static assertions, but do not each have an independent real two-voice run.
- **Gstack method read:** full autoplan chain, phase-marker enforcement, restore/interruption handling, and dual-voice E2E including `/home/wjq/.cache/parax-gstack-ref/test/skill-e2e-autoplan-chain.test.ts` and `/home/wjq/.cache/parax-gstack-ref/test/skill-e2e-autoplan-dual-voice.test.ts`.

### 3. plan-review

- **Covered — production/prose/commands:** locates and reads the complete plan, treats thin/missing sections as findings rather than refusing review, challenges premises and direction, updates the plan body, and rebuilds `## PARAX REVIEW REPORT` from the ledger for standalone runs.
- **Covered — artifact lifecycle:** no separate report file. Writes a typed `plan-review` JSONL record with plan fingerprint/commit; report replacement and interrupted standalone review recovery are tested. Missing/unreadable plan stops; partial plan remains reviewable; stale fingerprint/commit states are distinguished.
- **Covered — direct/required-plan/flow:** real direct test with a planted unsupported premise requires at least one finding and verifies production ledger write/read. `NO_PLAN` stops without ledger/report writes. `/autoplan` also consumes the inline version.
- **Covered — Claude/Codex:** shared protocol gives Claude outside voices and Codex visible single-host behavior.
- **Missing — auxiliary effect:** preloaded learning has no outcome-effect test. Real outside-voice execution is covered through the shared autoplan phase, not a standalone `/plan-review` call.
- **Gstack method read:** plan-CEO review finding-floor/count, plan mode, section-loading, and interruption tests including `/home/wjq/.cache/parax-gstack-ref/test/skill-e2e-plan-ceo-finding-floor.test.ts`.

### 4. plan-eng-review

- **Covered — production/prose/commands:** locates the plan, checks direction-review staleness, runs architecture/scope/complexity/error/security/test review, edits decisions one finding at a time, and rebuilds the report in standalone mode.
- **Covered — artifact lifecycle:** no separate report file. Writes typed `plan-eng-review` JSONL with `critical_gaps`, fingerprint/commit, and optional accepted-risk payload. Missing/unreadable plan, partial plan, stale prior-review evidence, interruption, and report replacement are covered.
- **Covered — direct/required-plan/flow:** planted hand-rolled UUID design must yield a finding; production ledger write/read and `critical_gaps` are observed. `NO_PLAN` stops cleanly. `/implement` readiness consumes this record.
- **Covered — Claude/Codex:** same shared host split as plan-review.
- **Missing — auxiliary effect:** prior learning has no outcome-effect test. Standalone real outside-voice invocation is represented by the shared mechanism rather than separately executed.
- **Gstack method read:** engineering-review finding floor/count, multi-finding batching, plan-mode, and section tests including `/home/wjq/.cache/parax-gstack-ref/test/skill-e2e-plan-eng-finding-floor.test.ts`.

### 5. plan-case

- **Covered — production/prose/commands:** reads the plan, BDD rules, review readiness, and full counter-evidence protocol; emits flat `### S<n>` Given/When/Then scenarios and validates them with `parax-case-validate.ts`.
- **Covered — artifact lifecycle:** one branch-keyed `<branch-safe>-plan-case.md`; prepare uses `.partial` and `.lock`, validates staged content, then same-directory rename. Existing case, partial/lock residue, duplicate/collision, invalid structure, empty scenarios, validation failure, publish failure, and lock-cleanup failure are tested. It writes a typed `plan-case` ledger record only after publication.
- **Covered — direct/required-plan/flow:** real direct output consumes `bdd/SKILL.md`; latest-plan selection and `NO_PLAN` stop are observed. Real plan→autoplan handoff and downstream implement/review case consumption are observed.
- **Covered — Claude/Codex:** same independent outside-voice mechanism for standalone and autoplan; Codex host uses single-host review.
- **Missing — semantic/outcome effect:** deterministic validation can prove Gherkin structure but not whether every scenario faithfully captures the plan. Existing real-agent tests cover one simple requirement; there is no planted multi-dimensional plan whose omitted boundary/failure/invalid-input case must be detected by the final adversarial pass.
- **Gstack method read:** no same business skill exists; method basis comes from complete gstack plan artifact, BDD-shaped workflow output, planted-omission review, atomic publication, and real-agent finding-floor tests. No gstack-only business was copied.

### 6. implement

- **Covered — production/prose/commands:** production locator chooses pipeline or standalone. Pipeline reads plan, plan-eng-review readiness, optional case, TDD, and scoped checklists; standalone reads TDD/checklists without fabricating prerequisites. Progress is branch diff + real tests, not a shadow state file.
- **Not applicable — own durable artifact:** implement edits project source/tests; it does not own a parax result file. It consumes plan/case/ledger and later review/ship consume the Git diff and test result.
- **Covered — modes/flow:** real standalone test performs RED→implementation→GREEN and reads TDD/checklists. Real pipeline tests cover clean prerequisites, explicit no-review/no-case override, headless no-confirm stop, and unresolved-risk stop. Full chain verifies exact plan/case handoff and ordered TDD evidence.
- **Covered — host generation:** Claude and Codex products are generated; host-native subagent suggestions are tested structurally.
- **Covered — rule effect:** `test/skill-e2e-checklist-consumption.test.ts` (`implement reads six selected references and builds their rules into the result`) runs standalone implement against six planted requirements, requires the six exact reference Reads, and observes each rule in the final code: duplicated hostnames are centralized, invalid pagination is guarded, traversal is rejected, profile compatibility is retained, owner lookup is batched, and the schema rollout expands, backfills, and supports rollback.
- **Missing — auxiliary effect:** preloaded learnings are searched but not proven to change implementation.
- **Gstack method read:** parax has an implementation phase that gstack lacks. Same-type basis is gstack command extraction/real subprocess tests, planted-defect review tests, real artifact handoff, and real source/test mutation; no nonexistent gstack `/implement` was invented.

### 7. review

- **Covered — production/prose/commands:** computes the effective branch/worktree target, refuses to substitute a different diff when base resolution fails, reads review checklist/domain checklists, runs adversarial passes, and reports findings without modifying source.
- **Covered — artifact lifecycle:** writes typed `review` JSONL only when a review actually ran; pipeline records plan/case scenario results, standalone records `plan:"none"`. Schema, malformed record rejection, plan fingerprint, no-diff/no-usable-pass suppression, and unreadable-target BLOCKED behavior are tested.
- **Covered — modes/flow:** standalone real agent catches a planted password leak; pipeline real agent consumes plan+case and records scenario findings/scope drift. Real dual-voice tests cover both pipeline and standalone shared prompts, ordering, diff payload, credential boundary, and zero repository mutation.
- **Covered — Claude/Codex:** Claude adversarial dual voice is active; Codex-generated review removes self-recursive Codex pass while preserving inline scope/completion checks and host-native checklist agents.
- **Covered — rule effect:** `test/skill-e2e-checklist-consumption.test.ts` (`review dispatches six domain references and gap sweep, then merges their findings`) requires the parent and its matching Agent to each read the exact full reference for all six domains plus `gap-sweep.md`; every corresponding planted defect must appear in that Agent's checklist-labelled JSON and in the merged report, while every planted source file remains byte-identical.
- **Missing — auxiliary effect:** prior learnings are not proven to alter a finding or decision.
- **Gstack method read:** full review E2E, review army, planted defects, diff fixtures, and self-verification regression tests including `/home/wjq/.cache/parax-gstack-ref/test/skill-e2e-review.test.ts` and `/home/wjq/.cache/parax-gstack-ref/test/skill-e2e-review-army.test.ts`.

### 8. ship

- **Covered — production/prose/commands:** pipeline and standalone branch explicitly; resolves base, runs tests, pre-landing review, plan completion, version derivation/bump, VERSION/package.json sync, CHANGELOG, bisectable commits, push/PR, and one-time plan-tune nudge.
- **Covered — artifacts:** updates VERSION/package.json/CHANGELOG and writes typed `ship` JSONL. Tests cover version synchronization, changelog coverage, commit split, plan completion, existing nudge marker, and no outward action in focused/plan-mode scenarios. Packed/fake-remote flows exercise release mechanics without touching the real remote.
- **Covered — modes/flow:** real agents distinguish pipeline vs standalone in plan mode; section-loading, release-file edits, plan-completion subagent, and complete-ship fixture wiring are observed.
- **Covered — host:** Claude and Codex use host-native audit dispatch; Codex generation waits for its agents and does not use Claude-only parameters.
- **Missing — auxiliary effect:** ship captures learnings but no test proves a generated learning is later consumed. The real external GitHub publish path is intentionally not run in ordinary tests; fake remote/CLI coverage is the safe same-type substitute, not a claimed real network publish.
- **Gstack method read:** ship version-sync, plan-completion invariants, section loading, idempotency, changelog/redaction, and fake external command methods including `/home/wjq/.cache/parax-gstack-ref/test/ship-version-sync.test.ts` and `/home/wjq/.cache/parax-gstack-ref/test/skill-e2e-ship-idempotency.test.ts`.

### 9. bdd

- **Covered — production/prose:** rule-only skill defines flat scenario form, observable Then clauses, source traceability, negative/failure/boundary coverage, and no implementation details.
- **Not applicable — own artifact/CLI:** BDD owns no writer or state. `plan-case` is the producer of the case artifact.
- **Covered — consumption:** real plan-case agent reads BDD and writes flat Given/When/Then; static format tests and the production validator reject structural violations.
- **Covered — host:** generated for Claude and Codex; no host-specific behavior beyond normal prose transformation.
- **Missing — semantic effect:** structural checks explicitly cannot judge whether scenarios cover the plan. One planted case-coverage omission test is needed through plan-case, not a generic keyword test over BDD prose.
- **Gstack method read:** same-type workflow-output shape and LLM outcome/finding methods; gstack has no same-named business skill.

### 10. tdd

- **Covered — production/prose:** rule-only skill defines RED→GREEN→REFACTOR, test-first evidence, real command output, anti-fake-test rules, and exceptions.
- **Not applicable — own artifact/CLI:** project tests/source and command results are the observable state.
- **Covered — consumption:** standalone and full pipeline real agents read TDD; ordered tool evidence proves test write, failing run with expected failure, production edit, and passing run.
- **Covered — host:** generated for both hosts with no special state.
- **Missing — prose semantic breadth:** current behavior proves the main cycle but not each exception/anti-pattern branch. Any added tests must be selected by a production decision branch and gstack same-type command/execution method, not a blanket prose judge.
- **Gstack method read:** real command execution and workflow evidence methods; gstack has no `/tdd` business skill.

### 11. checklists

- **Covered — production/prose:** one selection table controls eight domain checklists at write/review time; `gap-sweep.md` is explicitly review-only and `skills/review/checklist.md` is a separate inline pass.
- **Not applicable — durable artifact/CLI:** reference files are read-only inputs; implement/review outputs are the observables.
- **Covered — selection/wiring:** deterministic selection tests cover always-on, scope flags, small-diff/adaptive review behavior, defensive all-eight fallback, and generated inline dispatch. Real chain reads `testing.md` and `engineering.md`; standalone review catches a planted defect.
- **Covered — host:** Claude/Codex generate host-native dispatch and wait semantics; all generated Codex artifacts are checked.
- **Covered — rule effect:** the two real-agent cases in `test/skill-e2e-checklist-consumption.test.ts` plant separate observable defects and require the six write-time domain rules to change implementation plus the same six review rules and `gap-sweep.md` to produce checklist-labelled findings that survive the merge. Parent and matching executor Reads are checked separately; a mere Read is insufficient.
- **Gstack method read:** complete gstack review planted-defect, specialist dispatch, and checklist-finding methods; parax-specific shared write-time selection remains grounded in parax production code.

### 12. careful

- **Covered — production hook logic:** skill-scoped PreToolUse hook runs the real wrapper; tests cover destructive patterns, safe exceptions, malformed input fail-open, and exact Claude permission-decision shape.
- **Not applicable — durable artifact:** no state file; activation is session-scoped by the host.
- **Not applicable — Codex:** deliberately skipped because this is a Claude hook capability.
- **Covered — generated prose correctness:** `skills/careful/SKILL.md.tmpl` and the generated product now state that activation begins after `/careful`, lasts for the current conversation, and ends with that conversation; `test/careful-hook.test.ts` guards those exact claims.
- **Missing — activation effect:** the current tests invoke the hook directly and do not execute `/careful` in a real Claude session followed by a destructive Bash attempt.
- **Gstack method read:** full `/home/wjq/.cache/parax-gstack-ref/careful/SKILL.md` and hook-script tests; gstack states the hook is session-scoped and deactivates when the conversation ends.

### 13. freeze

- **Covered — production hook/commands:** plugin-level PreToolUse hook reads the state file every Write/Edit. Extracted setup Bash resolves an absolute boundary, rejects invalid paths, writes trailing slash, and the wrapper covers inside/root/sibling/outside/malformed/missing-path states fail-closed.
- **Covered — artifact lifecycle:** `~/.parax/freeze-dir.txt` is the state producer/consumer; setup and unfreeze tests run against isolated HOME. Missing state passes, corrupt/root/relative state denies.
- **Covered — flow:** setup and later hook invocations are tested separately against the same state shape; unfreeze removal is tested.
- **Not applicable — Codex:** skipped because it depends on Claude hooks.
- **Covered — generated prose correctness:** `skills/freeze/SKILL.md.tmpl` and the generated product say the state file follows the ordinary containment rule and that `/freeze` and `/unfreeze` update it through Bash; `test/freeze-hook.test.ts` sends the outside state-file path through the real hook and requires DENY.
- **Gstack method read:** full freeze/unfreeze skills, hook scripts, path investigation, and generated hook tests including `/home/wjq/.cache/parax-gstack-ref/test/hook-scripts.test.ts` and `/home/wjq/.cache/parax-gstack-ref/test/investigate-freeze-path.test.ts`.

### 14. unfreeze

- **Covered — production command:** published Bash deletes `~/.parax/freeze-dir.txt`, prints status, and is idempotent.
- **Covered — artifact lifecycle/flow:** test extracts the exact generated Bash, executes it in isolated HOME, verifies deletion, and repeats successfully; freeze hook then sees no state.
- **Not applicable — Codex:** skipped with freeze.
- **Covered — prose:** no distinct contradiction found after complete comparison with gstack.
- **Gstack method read:** complete unfreeze skill and hook tests.

### 15. context-save

- **Covered — production/prose/commands:** discovers project/branch/source skill, assigns timestamp+sequence+slug name, uses a lock, writes exact frontmatter plus Summary/Decisions/Remaining Work/Notes, and atomically publishes `.partial` via rename.
- **Covered — artifact lifecycle:** tests cover same-second sequence, unsafe slug, lock contention, interrupt-before-rename, rename failure, post-publish lock-cleanup failure, no overwrite, and Git immutability.
- **Covered — direct/flow:** real agent saves; repository changes; a separate restore agent finds and reads it.
- **Covered — host:** generated for both; paths rewrite under Codex.
- **Covered — prose:** no concrete contradiction found.
- **Gstack method read:** `/home/wjq/.cache/parax-gstack-ref/test/context-save-hardening.test.ts`, `skill-e2e-context-skills.test.ts`, and session-intelligence tests fully read.

### 16. context-restore

- **Covered — production/prose/commands:** discovers only published `.md` checkpoints, lists current-branch or `--all`, selects latest/index/title, reports HEAD/dirty drift, and treats `source_skill` as a suggestion rather than auto-executing it.
- **Covered — failure states:** `NO_CHECKPOINTS`, invalid selector, partial exclusion, cross-branch ordering, HEAD yes/no/unknown, dirty yes/no/unknown, and read-only behavior are tested.
- **Covered — direct/flow:** separate real agent reads the save artifact after code changes and performs no writes/cross-skill invocation.
- **Covered — host/prose:** generated for both; no concrete contradiction found.
- **Gstack method read:** same complete context tests as context-save.

### 17. learn

- **Covered — production CLI/store:** `log`, `remove`, and `search` use validated argv/stdin schemas; JSONL append/search/dedup/decay/cross-project behavior and atomic remove rewrite are tested, including malformed/corrupt records. Real Claude and real Codex agents execute search against preloaded state.
- **Covered — artifact lifecycle:** `~/.parax/projects/<slug>/learnings.jsonl`; writer, reader, prune/remove, corrupt-line filtering, atomic rename failure, and no-op removal are tested.
- **Covered — consumers/writers wiring:** planning/implement/review read prior learnings; planning/review/ship/codegraph capture learnings. Command presence and direct retrieval are covered.
- **Covered — host:** real generated Codex `parax-learn` is discovered and executes production CLI; credential mtime and repo immutability are checked.
- **Covered — prose correctness:** `skills/learn/SKILL.md.tmpl` and the generated product list all three production machine subcommands, `log`, `remove`, and `search`, and explain that prune composes `search` with `remove`; `test/learning-cli-contract.test.ts` derives the expected set from `LEARNING_SUBCOMMANDS`.
- **Missing — consumer effect:** no main-stage test preloads a distinguishable learning and proves plan/case/code/review output changes because of it. Search execution alone is insufficient.
- **Gstack method read:** full learn skill, storage/search/injection, and real-agent learnings tests including `/home/wjq/.cache/parax-gstack-ref/test/learnings.test.ts`, `gstack-learnings-search.test.ts`, `learnings-injection.test.ts`, and `skill-e2e-learnings.test.ts`.

### 18. plan-tune

- **Covered — production hooks/CLI:** preference/log/fallback hooks, config, stats, AUQ native/MCP answer shapes, question id/source/tool-use dedupe, corrupt/plain-object/prototype-key defenses, one-way and split-chain refusal, and interactive/headless/spawned fallback are deterministically tested.
- **Covered — artifact lifecycle:** isolated config/preference/question JSON/JSONL paths; malformed registry/config/log, duplicate events, partial lines, and corrupt preference preservation are covered.
- **Covered — direct/consumer wiring:** real agent runs `plan-tune` stats; real plan AUQ invocation and fallback tests observe AskUserQuestion behavior. Setup tests prove Claude settings receives the hook entries and that opt-in state survives reinstall.
- **Covered — Codex generated behavior:** Codex prose states tuning is unavailable where hooks/AUQ semantics do not exist; it does not silently claim Claude hook support.
- **Missing — installed end-to-end chain:** no packed install test invokes an actually installed Claude hook through a real question, records the answer, runs plan-tune, stores a preference, and shows a later real question being auto-decided. Current evidence is correct segments, not producer→installed hook→store→consumer in one chain.
- **Gstack method read:** plan-tune, question log/preference, hook, noninteractive setup, AUQ consistency/matrix, and auto-decide E2E tests fully read.

### 19. codegraph

- **Covered — production CLI/prose:** probe returns exit 0 fresh/unknown-age, 1 unavailable, 2 stale; stale remains available, untracked sources count, grammar-read failure does not flip availability, and every nonzero result is advisory.
- **Not applicable — parax-owned durable artifact:** `.codegraph` is external tool state; parax only probes it.
- **Covered — direct/consumer wiring:** CLI fixtures cover fresh/stale/unavailable/mtime/error shapes. Real agent executes unavailable probe and visibly falls back instead of blocking. Preamble wiring into main skills is statically covered.
- **Covered — host:** generated paths/tools are host-safe; no host-specific durable state.
- **Missing — real success path:** no real agent receives a successful probe, invokes the actual `mcp__codegraph__codegraph_explore` tool, and proves the result affects its work. Current real-agent evidence covers only degradation.
- **Gstack method read:** analogous brain/gbrain probe/detection/MCP verification tests, including `/home/wjq/.cache/parax-gstack-ref/test/brain-preflight.test.ts`, `gstack-gbrain-detect-mcp-mode.test.ts`, and `gstack-gbrain-mcp-verify.test.ts`.

### 20. parax-upgrade

- **Covered — production/prose/commands:** preamble check, explicit standalone flow, auto-update choices, identity validation before install, host-set preservation/repair, and doctor output are wired through production CLI/setup/runtime ownership.
- **Covered — state/artifact lifecycle:** disabled/force, newer/current registry, snooze, JUST_UPGRADED, CHECK_FAILED vs UP_TO_DATE, IDENTITY_MISMATCH, malformed cache, 10/60-minute cache classes, missing/legacy/invalid/partial/unreadable/conflicting ownership, and repair failure are tested under isolated HOME/prefix.
- **Covered — direct/flow:** packed package tests perform real install→upgrade→repair, refresh Claude canonical skills and regenerate Codex skills, preserve selected hosts, and leave source checkout HEAD/refs/status unchanged. Real agent disabled path proves no registry/install call.
- **Covered — Claude/Codex:** explicit both-host flow and per-host repair are tested; failure does not claim success.
- **Covered — prose:** no concrete contradiction confirmed after complete comparison. npm’s own replacement is not claimed to be transactionally rollbackable; doctor/repair covers detectable half-installed states.
- **Gstack method read:** full upgrade skill, three version migrations, migration checkpoint/ownership, relink, uninstall, and upgrade LLM tests.

### 21. codex

- **Covered — production adapter/prose:** `probe`, `detect`, `parse`, `run`, and `resume`; read-only sandbox, repository cwd, timeout, auth/version detection, JSONL parsing, answer/trace/tokens/session/recommendation/P1 fields, and explicit failure status taxonomy.
- **Covered — artifacts/state:** optional `codex-session.json` has exactly session_id/branch/saved_at and is saved only for explicit consult continuity; writer and generated-skill reader use the same slug. Missing/corrupt/truncated/invalid pointers are removed, pipeline calls do not clobber them. Session-import handles markers/fallback IDs, event pairing, dedupe, newest/--since selection, unanswered/no-session states.
- **Covered — direct/flow:** real adapter starts local Codex and obtains nonempty answer, command-execution trace, usage, session id, and read-only failure. Real Claude agent runs `/codex` through production adapter and reproduces exact answer/token evidence. Real Codex discovers generated `parax-learn` and executes it.
- **Covered — security/host:** temporary CODEX_HOME symlink supplies real auth; auth mtime, repository HEAD/refs/status, and external harness-boundary violations are checked. The `codex` skill is intentionally skipped on Codex host to prevent recursion.
- **Missing — consult continuity behavior:** recorded fixtures prove resume JSON shape and deterministic tests prove pointer production/consumption, but no real skill run chooses “continue,” sends only the follow-up through production `resume`, and exercises stale-session vs temporary-failure vs partial-answer recovery. Gstack has same-type resume flag/E2E coverage.
- **Gstack method read:** complete codex skill, E2E, plan-format, recommendation-substance, hardening, resume semantics, session import, and host config tests.

## Confirmed missing cells, not implementation plan yet

1. Prose contradictions: careful activation lifetime, freeze state-file PASS claim, learn subcommand count.
2. Rule-effect gaps: six implement domain checklists; six review domain checklists plus gap-sweep; security must be isolated from generic review wording rather than credited by association.
3. Main-stage learning effect: plan/autoplan/reviews/implement/review (and any other actual PRIOR_LEARNINGS consumer) need distinguishable input→changed outcome evidence selected from production wiring.
4. Semantic plan-case/BDD coverage: planted multi-dimensional requirement and an omitted scenario caught by the actual final review path.
5. Installed plan-tune chain: setup-installed hook→question event→preference→later auto-decision.
6. Codegraph real success path: successful probe→actual MCP tool call→used result.
7. Codex continuity: real `/codex` resume decision and recovery categories.
8. Selective prose/branch coverage remains to be derived per production decision branch; no generic 21-skill judge is justified.

## Cells explicitly not missing

- No separate artifacts for implement, BDD, TDD, checklists, or codegraph are expected.
- No Codex versions of hook-only careful/freeze/unfreeze, and no Codex-host `/codex`, are expected.
- No gstack-only browser/iOS/design/gbrain/QA business should be added.
- A real public push/PR is not required for safe test coverage when the exact production argv/state is exercised against fake remotes/CLIs.


## Evidence anchors

These anchors are the production behavior and the observing test used for each row. The full gstack files named in each row were read; `:1` anchors their file-level method declaration when the method spans the whole test.

- Shared renderer/hosts: `scripts/gen-skill-docs.ts:84`, `scripts/resolvers/index.ts:74`, `scripts/resolvers/gen-sections.ts:111`, `hosts/codex.ts:41`, `test/helpers/skill-behavior-registry.ts:61`.
- plan: writer `skills/plan/sections/plan-writing.md.tmpl:74`; real producer `test/skill-e2e-main-workflows.test.ts:202`; real handoff `test/skill-e2e-pipeline-handoffs.test.ts:1030`; gstack method `/home/wjq/.cache/parax-gstack-ref/test/skill-e2e-plan.test.ts:1`.
- autoplan: restore writer `skills/autoplan/SKILL.md.tmpl:147`; ledger writers `skills/autoplan/SKILL.md.tmpl:391`; real chain `test/skill-e2e-autoplan-chain.test.ts:101`; real dual voice `test/skill-e2e-autoplan-dual-voice.test.ts:73`; gstack method `/home/wjq/.cache/parax-gstack-ref/test/skill-e2e-autoplan-chain.test.ts:1`.
- plan-review: locator/review contract `skills/plan-review/SKILL.md.tmpl:43`; planted finding `test/skill-e2e-review-finding-floor.test.ts:76`; missing-plan stop is registered at `test/helpers/skill-behavior-registry.ts:181`; gstack method `/home/wjq/.cache/parax-gstack-ref/test/skill-e2e-plan-ceo-finding-floor.test.ts:1`.
- plan-eng-review: locator/staleness contract `skills/plan-eng-review/SKILL.md.tmpl:55`; planted finding `test/skill-e2e-review-finding-floor.test.ts:76`; readiness consumer `skills/implement/SKILL.md:1009`; gstack method `/home/wjq/.cache/parax-gstack-ref/test/skill-e2e-plan-eng-finding-floor.test.ts:1`.
- plan-case: writer `skills/plan-case/SKILL.md.tmpl:181`; validator/publish `skills/plan-case/SKILL.md.tmpl:365`; real BDD consumer `test/skill-e2e-main-workflows.test.ts:242`; structural-only semantic boundary `test/plan-case-coverage-gate.test.ts:1`.
- implement: mode fork `skills/implement/SKILL.md.tmpl:83`; standalone real behavior `test/skill-e2e-main-workflows.test.ts:361`; pipeline behavior `test/skill-e2e-pipeline-gates.test.ts:503`; checklist-read gap evidence `test/skill-e2e-pipeline-handoffs.test.ts:1117`.
- review: ledger schema `skills/review/SKILL.md.tmpl:433`; standalone planted finding `test/skill-e2e-main-workflows.test.ts:383`; pipeline scenario audit `test/skill-e2e-pipeline-gates.test.ts:419`; dual voice `test/skill-e2e-review-dual-voice.test.ts:318`; gstack method `/home/wjq/.cache/parax-gstack-ref/test/skill-e2e-review.test.ts:1`.
- ship: ledger schema `skills/ship/SKILL.md.tmpl:421`; real release edits `test/skill-e2e-ship-release-steps.test.ts:43`; mode split `test/skill-e2e-ship-mode-routing.test.ts:1`; gstack method `/home/wjq/.cache/parax-gstack-ref/test/ship-version-sync.test.ts:1`.
- bdd: format contract `skills/bdd/SKILL.md.tmpl:37`; real consumer `test/skill-e2e-main-workflows.test.ts:242`; static semantic boundary `test/bdd-format-contract.test.ts:90`.
- tdd: cycle contract `skills/tdd/SKILL.md.tmpl:101`; real cycle `test/skill-e2e-main-workflows.test.ts:361`; ordered full-chain evidence `test/skill-e2e-pipeline-handoffs.test.ts:1123`.
- checklists: selection table `skills/checklists/SKILL.md.tmpl:38`; selection tests `test/checklists-selection-rules.test.ts:94`; exact current real reads `test/skill-e2e-pipeline-handoffs.test.ts:1117`; gap-sweep has selection-only evidence at `test/checklists-selection-rules.test.ts:207`.
- careful: false activation claim `skills/careful/SKILL.md.tmpl:6`; production hook test `test/careful-hook.test.ts:51`; upstream session-scoped wording `/home/wjq/.cache/parax-gstack-ref/careful/SKILL.md:31`.
- freeze: false state-file claim `skills/freeze/SKILL.md.tmpl:77`; production containment `hosts/claude/hooks/freeze-hook.ts:24`; state tests `test/freeze-hook.test.ts:67`; upstream method `/home/wjq/.cache/parax-gstack-ref/test/hook-scripts.test.ts:1`.
- unfreeze: command `skills/unfreeze/SKILL.md.tmpl:34`; exact generated-Bash execution `test/skill-behavior-coverage.test.ts:37`.
- context-save: name/writer `skills/context-save/SKILL.md.tmpl:85`; publication guard `skills/context-save/SKILL.md.tmpl:147`; real save/restore chain `test/skill-e2e-context-checkpoint.test.ts:51`; gstack hardening `/home/wjq/.cache/parax-gstack-ref/test/context-save-hardening.test.ts:1`.
- context-restore: discovery `skills/context-restore/SKILL.md.tmpl:38`; real chain `test/skill-e2e-context-checkpoint.test.ts:51`; gstack agent method `/home/wjq/.cache/parax-gstack-ref/test/skill-e2e-context-skills.test.ts:1`.
- learn: false command count `skills/learn/SKILL.md.tmpl:45`; production command set `bin/parax-learning.ts:306`; direct real agent `test/skill-e2e-support-workflows.test.ts:110`; missing effect search has zero `Prior learning applied` assertions while known learning state appears at `test/skill-e2e-support-workflows.test.ts:114`; gstack injection method `/home/wjq/.cache/parax-gstack-ref/test/learnings-injection.test.ts:1`.
- plan-tune: stats/preferences `skills/plan-tune/SKILL.md.tmpl:43`; installed hook merge `test/npm-install-setup.test.ts:308`; direct hook behavior `test/question-hooks.test.ts:129`; real stats `test/skill-e2e-support-workflows.test.ts:141`; gstack installed-hook method `/home/wjq/.cache/parax-gstack-ref/test/setup-plan-tune-hooks-noninteractive.test.ts:1`.
- codegraph: status contract `skills/codegraph/SKILL.md.tmpl:139`; CLI fresh success `test/codegraph-cli.test.ts:104`; real unavailable path `test/skill-e2e-support-workflows.test.ts:178`; no test references `mcp__codegraph__codegraph_explore`, verified against known `parax-codegraph.ts` occurrences; gstack MCP method `/home/wjq/.cache/parax-gstack-ref/test/gstack-gbrain-mcp-verify.test.ts:1`.
- parax-upgrade: standalone flow `skills/parax-upgrade/SKILL.md.tmpl:24`; packed upgrade/repair `test/upgrade-install-repair.test.ts:1`; state taxonomy `test/upgrade-check.test.ts:1`; gstack migration method `/home/wjq/.cache/parax-gstack-ref/test/upgrade-migration-v1.test.ts:1`.
- codex: adapter contract `skills/codex/SKILL.md.tmpl:30`; subcommand set `bin/parax-codex.ts:554`; pointer round-trip `test/codex-session.test.ts:108`; real adapter/skill/host tests `test/skill-e2e-codex-real.test.ts:176`; no real resume call exists outside a forbidden-command assertion at `test/helpers/support-e2e-cases.ts:57`; gstack resume method `/home/wjq/.cache/parax-gstack-ref/test/codex-resume-flag-semantics.test.ts:1`.

## Negative-search self-checks

Before classifying absent evidence, each search was checked against a known positive and a fabricated negative:

- Checklist reference scan found `testing.md` in three test files and the fabricated `never-a-real-checklist-9f3a.md` in zero; only `testing.md` and `engineering.md` appear in the real full-chain read assertion at `test/skill-e2e-pipeline-handoffs.test.ts:1117`.
- Gap-sweep scan found the name three times at `test/checklists-selection-rules.test.ts:207`-`211`, found its distinctive behavior clauses zero times, and found fabricated `never-gap-sweep-sentinel-71d9` zero times.
- Learning scan found `learnings.jsonl` in five test files, found `Prior learning applied` zero times, and found fabricated `never-learning-sentinel-4ab8` zero times.
- Codegraph scan found `parax-codegraph.ts` in four test files, found either production MCP tool spelling zero times, and found fabricated `never-codegraph-sentinel-c4e1` zero times.
- Codex continuity scan found production adapter references in eight Codex/E2E files, found no real `CODEX_SAVE_SESSION=1` call, and found fabricated `never-codex-resume-sentinel-18b4` zero times.
- Careful scan found hook evidence in three test files, found no real skill-execution fixture beyond static registries/direct hook tests, and found fabricated `never-careful-sentinel-a877` zero times.
