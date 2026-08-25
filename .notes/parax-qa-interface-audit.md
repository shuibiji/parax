# ParaX QA Interface Audit

> Fact-only audit of current ParaX mechanisms relevant to QA. It does not approve a QA design.

## 1. Current production surface

The current `skills/` inventory has 26 directories and includes `plan`, `plan-case`, `implement`, `review`, `ship`, `tdd`, `checklists`, and four Design Skills. It has no `qa` or `qa-only` directory. A full production scan also found no `QA_METHODOLOGY`, QA report path, QA baseline, QA artifact CLI, Review/Ship QA-run consumer, or QA setup branch.

This means ParaX currently has strong pieces that a QA workflow could consume, but no QA business action is wired end to end.

## 2. Shared skeleton, build, and installation

- Skill sources are discovered from `skills/*/SKILL.md.tmpl`; section templates and passive manifests are supported.
- `scripts/resolvers/index.ts` is the central placeholder registry. Unknown/unresolved placeholders fail the bounded render.
- Claude products retain carved section files. Codex products are host-rendered, path-rewritten, and section-inlined.
- Claude setup installs all generated Skills and links runtime `assets`, `bin`, `docs`, `hosts`, `lib`, `scripts`, `skills`, and `package.json` (`hosts/claude.ts:37`). Codex skips only `codex`, `careful`, `freeze`, and `unfreeze` (`hosts/codex.ts:41`). A future QA template would therefore be discovered/generated/installed without a QA-specific installer branch.
- Setup is explicit and selected-host only. There is no `postinstall`.

Setup now proves the Browser prerequisite before it mutates a selected host installation. `setup.ts:609-629` calls the production launch probe, installs only Playwright Chromium after a failed probe, and requires a successful second probe; the sequencing contract is exercised at `test/browser-setup.test.ts:16-29`, and the packed selected-host installation remains covered by `test/npm-install-setup.test.ts`. There is still no `postinstall`.

## 3. Exact Plan selection and direct modes

`bin/parax-plan-locate.ts:100-111` selects only a unique current-origin Plan or a unique project Plan. Multiple candidates return `choice-required`; no mtime choice is made.

`scripts/resolvers/gen-plan-selection-policy.ts:24-44` supplies four consumer modes:

- `required`: no Plan routes to the prerequisite flow;
- `choose`: no Plan reaches the consumer’s explicit mode fork;
- `standalone`: no Plan runs without Plan-scoped checks;
- `skip`: no Plan omits only that report.

An active/user-named exact path wins and is never silently replaced. Unreadable exact paths stop. Candidate ambiguity is shown to the user (`scripts/resolvers/gen-plan-selection-policy.ts:37-39`). A selected Plan is read in full and content-matched to the request.

Operational Skills already use this distinction: `implement`, `review`, and `ship` can run standalone; `autoplan`, planning reviews, and `plan-case` require a Plan.

## 4. Plan and embedded CASE

The Plan is a project-level artifact under `~/.parax/projects/<slug>/`. New publication stages a `.partial` file and renames it once; revision uses the production one-target Plan artifact writer (`skills/plan/sections/plan-writing.md.tmpl:71-214`).

`plan-case` embeds one terminal `## PARAX CASE REPORT` in the exact selected Plan. It:

- reads the whole Plan and freezes Design evidence (`skills/plan-case/SKILL.md.tmpl:54-81`);
- stages a complete replacement body outside the Plan;
- requires flat Given/When/Then scenario blocks and concrete Then assertions;
- maps every Approved Mockups run ID to an exact `parax-visual-target` marker (`skills/plan-case/SKILL.md.tmpl:81,226-230`);
- validates the staged body, atomically replaces only the CASE section, validates the final Plan, then writes ledger evidence (`skills/plan-case/SKILL.md.tmpl:269-339`).

`lib/bdd-case-shape.ts` rejects missing/out-of-order stages and extra second-level groups. `lib/case-visual-target.ts` rejects duplicate, outside-scenario, unknown, and unmapped visual targets. `lib/plan-artifact.ts` guards generated-section order and duplicate CASE/Review/Approved Mockups sections.

`implement`, `review`, and `ship` consume the embedded CASE. They keep the complete Plan primary; CASE adds executable behavior obligations and never narrows the Plan.

## 5. Implement, TDD, and write-time checklists

Pipeline Implement validates the exact Plan, engineering-review evidence, optional CASE, and Design identity. Invalid CASE/Plan stops rather than silently becoming “no CASE” (`skills/implement/SKILL.md.tmpl:179-210`). A valid CASE scenario drives an acceptance/contract RED and then the inner RED→GREEN→REFACTOR loop (`skills/implement/SKILL.md.tmpl:325-355`). No CASE is allowed after an explicit decision and uses classic TDD.

Implement discovers the real project test command from build config; it does not guess. It detects already-completed work from the diff/tests and resumes at the first uncovered scenario/unit. There is no Implement status file; progress is code, tests, commits, and the next run’s coverage table.

The checklist source of truth is `scripts/resolvers/gen-review-parallel-checklists.ts:39-48`:

- always: testing, maintainability, engineering;
- conditional: correctness, security, performance, data-migration, api-contract;
- unknown scope: load all eight.

Implement reads the applicable checklist files before writing and re-reads/audits them before completion. Review and Ship use the same selection table at review time. A green test suite does not replace checklist evidence.

## 6. TODO lifecycle

`scripts/resolvers/gen-todos-policy.ts:2-28` classifies every current Skill. Planning/review/Ship own shared read/write stages; Implement may write; `plan-case`, `tdd`, and most utilities ignore TODOs.

The production CLI supports check, identity-based add/update, pending-ship annotation, completion, staged replacement, and stats. Writes require the workflow’s explicit decision. A repeated identical add is a no-op. Review may annotate a proven existing item as fixed, but only Ship moves it to `## Completed` (`scripts/resolvers/gen-todos-policy.ts:70-127`).

No QA/QA-only classification exists because the Skills do not exist.

## 7. Review and Review ledger

Review runs standalone or against an exact Plan. Pipeline Review reads the complete Plan, validates the optional CASE, checks every CASE scenario against implementation and a real asserting test, and still audits non-CASE Plan obligations.

Review reads the shared checklist and full changed/untracked files. Checklist failures/timeouts are recorded rather than counted as zero-finding success. Behavior fixes use TDD; Plan/CASE remain read-only.

For a Plan with Approved Mockups, Review requires exact current executable visual evidence. It calls `parax-visual-compare.ts check-current`; missing, stale, dirty, UNVERIFIED, or mismatched evidence is non-waivable and blocks (`skills/review/SKILL.md.tmpl:145-161,420-421`). A completed visual FAIL remains FAIL and requires fix/rerun or an explicit accepted deviation.

Review writes no report file (`skills/review/SKILL.md.tmpl:444-448`). The conversation carries findings; the append-only Review JSONL row is the disk artifact. `bin/parax-review-log.ts` validates Plan ownership/finding shape, appends only valid JSON, reads current-branch plus Plan-bound cross-branch records, and prints `---HEAD---` for currentness checks.

## 8. Ship

Ship freezes `SHIP_MODE` plus the exact `PLAN_PATH`/basename once. Standalone skips Plan-scoped checks; pipeline reuses that exact path and does not rerun the locator (`skills/ship/sections/plan-completion.md.tmpl:4-11`).

Current Ship mechanisms include:

- real project test bootstrap/run/triage;
- code-path/user-flow coverage audit with a unit/E2E decision matrix (`skills/ship/sections/test-coverage.md.tmpl:21-72`);
- Plan completion and `Verify:` command execution;
- pre-landing Review/checklists and CASE implementation/assertion coverage;
- exact visual currentness for Approved Mockups;
- VERSION/CHANGELOG, commits, push, PR create/update, TODO completion;
- append-only Ship metrics.

Every verification reruns on every `/ship`; only VERSION state, remote SHA, and PR/MR state prevent repeated outward actions (`skills/ship/SKILL.md.tmpl:88-95`). Step 20 explicitly says no Skill automatically consumes Ship metric fields today (`skills/ship/SKILL.md.tmpl:391-405`), so those rows are audit history only.

A verified stale reference exists: `skills/ship/SKILL.md.tmpl:66` says `FETCH_FAILED` is handled in “Step 6”, but the actual fetch and failure gate are in Step 3 at `skills/ship/SKILL.md.tmpl:164-184`; no Step 6 heading exists in the root or section templates.

Neither Review nor Ship reads a QA run or checks QA evidence currentness.

## 9. Design and executable visual evidence

Design runs, approvals, finalized prototypes, dependencies, audits, and Design-system writes use exact run identities. Implement accepts a finalized prototype only when exact Plan/run selection makes it eligible; it never chooses newest (`skills/implement/SKILL.md.tmpl:213-250`).

`lib/design-visual-comparison.ts` stores PASS/FAIL/UNVERIFIED per scenario/target and binds final evidence to Plan, CASE hash, Design hash, commit, and clean-tree state. `checkVisualComparisonCurrent` rejects non-finalized/non-PASS artifacts, stale Plan/CASE/Design/commit identity, and dirty evidence (`lib/design-visual-comparison.ts:523-549`). `bin/parax-visual-compare.ts:205-243` maps PASS/FAIL/UNVERIFIED/currentness to executable exits 0/2/3.

The schema already permits a QA owner, but no QA workflow creates or consumes QA-owned visual comparison evidence. Design PASS cannot prove that QA executed a CASE.

## 10. Browser runtime

ParaX now has the aligned local Browser contract needed by Design and a later QA executor:

- Profile resolution is explicit absolute path, then `PARAX_CHROMIUM_PROFILE`, then the shared default `<state-root>/chromium-profile`; project daemon state and bounded console/network/dialog/audit logs remain isolated under each project (`lib/browser-state.ts:20-72`).
- Profile ownership and guarded Chromium singleton cleanup follow the resolved Profile path (`lib/browser-state.ts:75-83,215-251`). There is no Browser `session.json`; live tabs come from the active context, while Cookies, localStorage, and IndexedDB persist natively in the Profile.
- The typed command surface includes navigation, DOM/accessibility reads, refs, interaction, console/network, Cookies/storage, performance, screenshots/responsive capture, upload/download, dialogs, tabs, and `handoff`/`resume`/`state` (`lib/browser-commands.ts:15-23`).
- Navigation blocks metadata aliases, encoded forms, IPv4-mapped IPv6, ULA/link-local IPv6, and DNS results that resolve to blocked metadata addresses while retaining localhost/private development targets (`lib/browser-commands.ts:203-278`).
- Page-derived read fields are untrusted-envelope wrapped; forged sentinels are escaped and hidden/ARIA injection content is removed (`lib/browser-content-security.ts:40-127`; `test/browser-manager.test.ts:199-237`).
- Cookie import defaults to the current target domain and rejects cross-target domains (`lib/browser-manager.ts:859-897`; `test/browser-manager.test.ts:266-286`).
- Headed handoff preserves live tabs, Cookies, localStorage, and sessionStorage in memory, and failed headed launch restores headless control (`lib/browser-manager.ts:414-450`; `test/browser-manager.test.ts:288-361`).
- Console/network/dialog/audit evidence is persisted as bounded private JSONL (`lib/browser-manager.ts:239-277,451-476`; `test/browser-manager.test.ts:239-264`).
- Screenshot output is downscaled to a 2000-pixel longest dimension (`lib/browser-commands.ts:11`; `lib/browser-manager.ts:773-841`). Design audit registration accepts the exact deterministic downscale while preserving the source viewport identity (`lib/design-audit.ts:141-155`).
- Setup launch-probes Chromium, installs Chromium only when needed, and probes again (`lib/browser-setup.ts:8-39`; `setup.ts:609-629`).
- Browser file writes remain bounded to the repository, project Browser state, and the exact project `design-audits` subtree (`bin/parax-browser.ts:387-397`). The generated Design command is executed end to end at `test/design-prose-commands.test.ts:194-274`.

Browser is therefore ready to be reused as one QA executor. It is still not a substitute for internal backend, worker, CLI, library, or migration behavior with no browser-observable boundary.

## 11. Existing test evidence

Current tests cover the reusable pieces with multiple methods:

- exact Plan selection, ambiguity, unreadable inputs, and active-path preservation;
- CASE shape, atomic replacement, rerun safety, visual-target mapping, and Ship revalidation;
- Design/finalized/audit lifecycles and visual PASS/FAIL/UNVERIFIED/stale CASE evidence through real CLIs;
- TDD transcript order and paid Implement interruption/resume;
- checklist selection/completeness/required reads;
- TODO identity/idempotency/reorganization/Ship completion;
- Review ledger validation/currentness and Review interruption/recovery;
- Ship correlation, rerun, outward-state recovery, and complete pipeline/standalone fixtures;
- Browser Profile contention/native persistence, CLI/daemon/security/state, metadata blocking, untrusted content, Cookie binding, bounded logs, handoff rollback, Xvfb, screenshot downscaling, setup probe/install/re-probe, package installation, and real generated Design Browser commands (`test/browser-alignment-contract.test.ts:32-120`; `test/browser-manager.test.ts:153-458`; `test/design-prose-commands.test.ts:194-274`).

These tests prove reusable mechanisms. They do not prove a QA Skill, QA report/finalization/currentness, scope-aware CASE executor mapping, QA-only mutation safety, QA Review/Ship consumption, QA interruption/recovery, or QA setup installation, because those production paths do not exist.

## 12. Current factual gaps

- No QA/QA-only Skill source or generated product.
- No shared QA resolver or QA carved sections.
- No QA artifact/finalizer/currentness CLI or report template/taxonomy.
- No scope-to-executable-boundary selector. Ship’s test audit distinguishes unit vs E2E, but it is not a QA runtime executor map.
- No direct/no-Plan QA flow and no exact Plan/CASE QA flow.
- No QA TODO classification.
- No Review/Ship QA evidence consumer.
- No QA interruption/resume/rerun/baseline behavior.
- No QA free/mutation/paid/package/setup/pollution test registrations.

The former shared Browser prerequisites are now closed and verified. The remaining gaps are QA business wiring and its own artifacts, executors, consumers, recovery, and tests; they are not Browser or Design gaps.
