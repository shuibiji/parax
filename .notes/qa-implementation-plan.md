# ParaX QA Implementation Plan

> Status: one verified proposal after the full gstack QA/Browse/test audit and the current ParaX mechanism audit. It is not approved. It authorizes no QA production change.
>
> Evidence: `.notes/gstack-qa-complete-audit.md`, `.notes/parax-qa-interface-audit.md`, `.notes/qa-gap-matrix.md`, and `.notes/browser-design-alignment-audit.md`. Browser and Design prerequisites named in the earlier draft are now implemented and verified; this proposal still authorizes no QA production change.

## Plain-language decision

Add two directly invocable Skills built on one shared mechanism:

- `/parax-qa-only`: execute the real behavior and report it. It may read Plan, CASE, config, tests, and source when needed to find a non-browser boundary, but it never changes business source/tests/TODOs/Git state or commits.
- `/parax-qa`: execute the same baseline first. Only a reproduced failure may enter TDD repair, write-time checklist audit, regression proof, exact retest, TODO disposition, and commit.

Browser is one executor, not the definition of QA. ParaX first determines the real observable boundary. Pure backend, worker, CLI, library, and migration behavior must not be sent through Browser just to make the workflow look complete. If no safe executable boundary exists, the result is `UNVERIFIED`, never PASS.

The main chain remains unchanged:

```text
plan → autoplan → plan-case → implement → review → ship
```

QA remains optional and directly invocable. Ship runs a bounded report-only CASE verification inside its existing Plan completion section; Ship does not invoke repair QA.

## 1. Align what is genuinely shared with gstack

Use the upstream business skeleton where it fits:

1. two independent entries, QA-only and repair QA;
2. one generated shared methodology consumed by both;
3. a real persistent Playwright runtime;
4. authentication/user-handoff handling;
5. structured issue evidence, screenshots, report, and explicit baseline;
6. bounded report-only execution in Ship;
7. generated Claude/Codex products and selected-host setup;
8. validation by static guards, real commands, synthetic production inputs, semantic judges, and real Skill E2E.

Do not copy the upstream weaknesses:

- universal browser-only execution;
- newest/mtime test-plan selection;
- date-based report/screenshot overwrites;
- report/baseline without finalization/currentness;
- QA-only safety proved only by banning Edit;
- partial/error-max-turn results counted as success;
- Design evidence relabeled as QA evidence;
- skipped Ship QA presented as verified delivery.

ParaX has no gstack-style root router/proactive registry. The ParaX equivalent is generated Skill frontmatter, `llms.txt`, host rendering, and explicit setup. Do not add a second routing architecture only for QA.

## 2. Shared Skill and build structure

### Handwritten production sources

```text
skills/qa/SKILL.md.tmpl
skills/qa/sections/manifest.json
skills/qa/sections/intake.md.tmpl
skills/qa/sections/execute-and-evidence.md.tmpl
skills/qa/sections/repair-and-regression.md.tmpl
skills/qa/sections/report-and-todos.md.tmpl
skills/qa/references/issue-taxonomy.md
skills/qa/templates/qa-report-template.md

skills/qa-only/SKILL.md.tmpl
skills/qa-only/sections/manifest.json
skills/qa-only/sections/intake.md.tmpl
skills/qa-only/sections/execute-and-report.md.tmpl

scripts/resolvers/gen-qa-methodology.ts
lib/qa-artifact.ts
lib/qa-execution.ts
bin/parax-qa-run.ts
```

`skills/qa-only` reads the shared taxonomy/report template through `${PARAX_ROOT}/skills/qa/...`; do not duplicate those assets.

### Shared resolver

Register `QA_METHODOLOGY` in `scripts/resolvers/index.ts` with a closed set of fragments:

```text
{{QA_METHODOLOGY:baseline}}
{{QA_METHODOLOGY:repair}}
{{QA_METHODOLOGY:ship}}
```

- `baseline` owns scope classification, executor selection, target safety, execution records, evidence rules, and PASS/FAIL/UNVERIFIED semantics.
- `repair` owns only the reproduced-failure → TDD/checklist → retest → TODO/commit loop.
- `ship` owns the bounded, report-only CASE subset and release behavior.

The two direct Skills consume the same baseline bytes. Ship consumes the Ship fragment in its existing Plan completion section. Unknown fragments fail the build. No template hand-copies the shared logic.

### Generated products and installation

The existing builder must generate/freshness-check:

```text
skills/qa/SKILL.md and sections
skills/qa-only/SKILL.md and sections
.agents/skills/parax-qa/SKILL.md
.agents/skills/parax-qa-only/SKILL.md
llms.txt entries
```

Claude keeps carved sections; Codex gets the normal fully inlined/path-rewritten product. Setup discovers both automatically. Do not add `postinstall`, install unselected hosts, or create a QA-only runtime root.

## 3. Intake and exact input selection

Use this order once per run, then freeze it:

1. explicit user target/environment/command and explicit exact Plan path;
2. active exact Plan path already carried by the workflow;
3. the shared safe Plan locator;
4. the current request, diff, project entry points, and test conventions.

Rules:

- An explicit/active exact Plan that is unreadable stops. Never substitute another Plan.
- Multiple Plan candidates require exact selection; never choose first/newest/mtime.
- A selected Plan whose content does not match the request blocks until the exact Plan is chosen.
- No Plan is valid standalone direct QA/QA-only.
- A valid Plan without CASE permits exploratory QA, but the report must say `caseStatus: NOT_PROVIDED` and claim no CASE coverage.
- Invalid Plan, malformed CASE, unknown visual target, or Plan/CASE/Design identity mismatch blocks Plan-bound execution. Never downgrade it to standalone.
- Ship reuses frozen `SHIP_MODE`, `PLAN_PATH`, and `PLAN_BASE`; it never reruns the locator.

Do not add a gstack-style separate test-plan file. The exact Plan plus embedded CASE is the stronger source. Existing Plan `Verify:` commands remain general verification; a fresh QA record may reference one only when the exact command/result is also the mapped CASE boundary.

## 4. Scope labels and four executor kinds

Do not build a separate runtime adapter for every technology. Record the business scope separately, then use four small executable kinds.

| Business scope | Executable kind | Required proof |
|---|---|---|
| UI/browser | `browser` | DOM/accessibility, interaction, console/network, state, screenshot; visual compare only for mapped Approved Mockups |
| HTTP/RPC | `http` or project `command` | status, headers/body/schema, auth behavior, and declared side effects |
| Internal service/module | project `test`/`command` | real public/service entry point, return/error, logs, and persisted effect |
| Worker/queue/job | project `test`/`command` | isolated queue/store, consumption, retry/idempotency, terminal state |
| CLI | `command` | exact argv/stdin, exit, stdout/stderr, file/state effects |
| Library/SDK | project `test`/`command` | public API return/error/side effects |
| Migration/data | project `test`/`command` | disposable approved store, before/after schema/data, rollback where supported |
| Build/config/startup | `command` | parser/build/startup/health exit and generated/state assertions |
| Approved visual target | `visual` after `browser` capture | exact scenario/run mapping and executable PASS/FAIL/UNVERIFIED |
| Mixed | several records | every applicable boundary; one passing boundary never covers another |
| Native/device without approved runner | none | `UNVERIFIED` |
| No safe boundary | none | `UNVERIFIED` |

`lib/qa-execution.ts` validates typed records and runs only:

- Browser through `parax-browser.ts`;
- bounded HTTP through validated `fetch`;
- argv-based process/test execution with cwd, timeout, and environment allowlist;
- visual comparison through `parax-visual-compare.ts`.

For Browser records, the QA executor copies only the exact redacted command result and referenced bounded console/network/dialog/audit slice into that run's `evidence/executions/<record-id>/`. Mutable project Browser logs are inputs, not finalized QA evidence, and the QA run never points at them as its durable proof.

It does not ask a model whether an arbitrary output “looks correct.” PASS comes from explicit assertions, project test results, HTTP checks, Browser state checks, or visual comparison exit 0. FAIL comes from an executed assertion. A required boundary that cannot run is UNVERIFIED. Deterministic Browser assertions may compare the escaped envelope payload as data inside the executor, but the report/evidence keeps the untrusted envelope and never re-emits page content as instructions.

Executor selection happens before any executor starts. Only applicable executors run. A backend-only target records Browser and visual scope as `NOT_APPLICABLE`, makes zero Browser/Chromium calls, and creates no Browser or visual evidence. `NOT_APPLICABLE` records do not prevent overall PASS; they only prove that the boundary was considered and excluded.

## 5. Target safety and verified Browser foundation

The shared Browser prerequisite is complete before QA production starts:

1. Profile resolution is explicit absolute override, then `PARAX_CHROMIUM_PROFILE`, then one shared `<state-root>/chromium-profile`; daemon state and bounded logs remain project-local.
2. The Profile lock and guarded Chromium singleton cleanup follow the resolved Profile. Browser has no `session.json`; native Profile data persists, while handoff transfers live tabs, Cookies, localStorage, and sessionStorage in memory.
3. Metadata aliases, numeric forms, IPv4-mapped IPv6, ULA/link-local IPv6, and DNS results resolving to metadata addresses are blocked without blocking localhost/private development targets.
4. Page-derived reads use escaped untrusted-content envelopes and hidden/ARIA injection stripping. Generated `@e*` handles remain separate trusted interaction identifiers.
5. Cookie import is bound to the current HTTP(S) target domain; secret values remain redacted unless the current run explicitly authorizes access.
6. `handoff`/`state`/`resume` support user-completed login, 2FA, CAPTCHA, and other browser-only intervention. Failed headed launch restores headless control; credentials never enter command arguments.
7. Console, network, dialog, and command audit evidence is bounded, private, redacted, and project-local.
8. Screenshots are downscaled to a 2000-pixel longest dimension. Design preserves declared viewport identity for valid downscaled audit evidence and rejects approved visual targets that cannot fit this executable boundary.
9. Explicit selected-host setup launch-probes Chromium, installs Chromium only after a failed probe, and requires the second probe to pass. There is still no `postinstall`.
10. Browser writes are bounded to the repository, project Browser state, and the exact project `design-audits` subtree. Existing legacy project Profiles are neither copied nor deleted; an absolute `--profile` override is the explicit compatibility path.

QA reuses this runtime; it does not add a second Browser, Profile, daemon, setup branch, content wrapper, or screenshot policy.

Direct target rules:

- Auto-discovery may probe only the current project’s local/test targets.
- A user-named external target is allowed only within the named scope.
- Production or uncertain targets default to non-mutating reads. Form submits, write APIs, queue publication, migrations, destructive commands, payment, or real-user effects require an explicit target-specific decision.
- QA never performs load/DoS testing.
- Credentials stay in the shared Profile, current-target Cookie import, or headed handoff UI; credential bytes never enter Plan, CASE, report, run metadata, screenshots, command arguments, or logs.

## 6. One machine artifact, one human report

Store outside the checkout:

```text
~/.parax/projects/<slug>/qa-runs/<run-id>/
├── run.json                     # sole QA machine authority
├── report.md                    # human rendering of run.json
└── evidence/                    # only referenced, bounded, redacted evidence
    ├── executions/              # <record-id> files for command, HTTP, or Browser proof
    └── visual/                  # created only when visual scope is applicable
        ├── visual-comparisons.json
        ├── targets/
        └── screenshots/
```

`run-id` is a lowercase UUID generated once when the run opens; the directory basename and `run.json.runId` must match exactly. Evidence record IDs are the validated executor-record IDs from `run.json`, not timestamps or user-provided path fragments. Evidence subdirectories are created only when that evidence kind is applicable, so a backend-only run has no Browser or visual evidence directory.

Do not add separate event, issue, outcome, or index artifacts. Execution, issue, fix, regression, and disposition records live inside `run.json`. `evidence/visual/visual-comparisons.json` is subordinate visual evidence referenced by `run.json`, not a second QA result authority. Source regression tests remain in the project because the project test suite is their real consumer.

### `run.json` identity and lifecycle

Required fields:

```text
version, runId, owner (qa | qa-only | ship)
state (open | finalized)
createdAt, finalizedAt
Plan absolute path/basename/hash or null
CASE hash/status and Design hash/run IDs or null
source commit, dirty fingerprint, target revision identity
start/end checkout fingerprints
requested target and redacted target identity
scope labels and executor records
assertions, exits, bounded redacted evidence references
issue, fix, regression, TODO, and commit records
explicit baselineRunId or null
overall PASS | FAIL | UNVERIFIED
```

Status rules:

- per-record `PASS`, `FAIL`, `UNVERIFIED`, or `NOT_APPLICABLE`;
- overall PASS only when every required record passed;
- any executed required assertion failure makes overall FAIL; retain any additional unverified count;
- with no FAIL but at least one required unexecuted boundary, overall UNVERIFIED;
- an open run satisfies no consumer;
- an external deployment can clear code currentness only when a deploy/revision identity ties it to the reviewed commit; otherwise it remains useful report evidence but not code-clearance evidence.

### Writes and finalization

Evidence files are written once. `report.md` is staged and installed once. Finalization validates every referenced file/hash, then performs one staged `run.json` plus one rename over that one target. There is no plan lock, directory lock, multi-file transaction, or cross-file consistency protocol.

Open `run.json` may be updated atomically while work continues. Finalized `run.json` is immutable. A rerun creates a new run ID. A baseline is chosen by explicit run ID only; never newest/mtime.

Every artifact has a consumer:

| Artifact/data | Consumer |
|---|---|
| open `run.json` | recovery/list/discard flow only |
| finalized `run.json` | report verification, Review, Ship, explicit baseline comparison |
| `report.md` | user and PR/release summary |
| evidence files | finalizer, report links, Review/Ship evidence inspection |
| subordinate `evidence/visual/visual-comparisons.json` | `run.json` finalizer and exact visual-evidence inspection; never an independent QA verdict |
| regression test/source commit | project test suite, Review, Ship |
| deferred TODO | later work and Ship completion |

## 7. Direct `/parax-qa-only`

1. Freeze inputs, exact Plan mode, safe target, source identity, and checkout fingerprint.
2. Read source/config/tests when needed to locate the real boundary; “report-only” means no mutation, not artificial blindness.
3. Initialize an open run outside the checkout.
4. Execute every selected scope with the typed executor records.
5. For mapped Approved Mockups, capture the exact CASE state and create QA-owned visual comparison evidence. Never reuse Design Review PASS as QA PASS.
6. Write the report and finalize only after the end fingerprint matches the start fingerprint for HEAD, refs/config, index, tracked worktree, and pre-existing untracked files, excluding only declared runtime outputs.
7. If mutation is detected, do not reset/clean/stash it. Report exact differences and remain UNVERIFIED/BLOCKED until the user resolves them.
8. Never edit source/tests/TODOs, stage, commit, push, or open/update a PR.

Host tool deny-lists should omit source-edit tools where possible, but the executable fingerprint is the real guard because Bash/Write can otherwise mutate the checkout.

## 8. Direct `/parax-qa`

The baseline through final issue classification is the same as QA-only.

Only an executable reproduced failure enters repair:

1. preserve the exact failing record and evidence;
2. classify fix-now versus explicit defer;
3. require a clean repair boundary for each file. Unrelated dirty files are preserved and never staged; a target file with pre-existing changes requires an explicit decision;
4. load the shared write-time checklists from the actual touched scope;
5. add the narrowest meaningful RED regression/acceptance proof;
6. make the smallest production fix;
7. run GREEN plus the affected project checks;
8. rerun the exact failing boundary, adjacent affected boundaries, and final selected set;
9. stage only issue-owned files one at a time and create one bisectable issue commit containing its regression proof and fix;
10. annotate a proven existing TODO as pending Ship, or add one canonical TODO only when the user explicitly defers a reproduced issue;
11. finish by recommending `/parax-review`. QA never grants its own code-review clearance.

If the Plan/CASE requirement is wrong, stop repair and route to the exact planning stage. Do not edit Plan/CASE from QA. Deterministic assertion failures are never retried unchanged. Only transport/startup failures get one unchanged retry; after the same external path fails twice, change the path or finalize UNVERIFIED.

## 9. Plan/CASE execution

For a valid selected Plan:

- the complete Plan remains the primary requirement;
- every CASE scenario gets at least one execution record, and every Then maps to a concrete assertion;
- one scenario may require several scopes;
- implementation-only constraints remain Review/Ship obligations and are not invented as runtime CASE checks;
- each Approved Mockups run ID maps to the scenario carrying that exact visual target;
- an approved target whose longest dimension exceeds 2000 pixels is UNVERIFIED at visual initialization; QA never resizes or substitutes the frozen target;
- a missing scenario implementation is FAIL when the boundary executes and proves absence, or UNVERIFIED when it cannot be executed safely;
- the run records complete scenario coverage; omitted scenarios cannot disappear from the result.

A Plan without CASE may still run exploratory QA, but no CASE coverage field is fabricated. An invalid CASE blocks Plan-bound QA.

## 10. Review consumer

Review gains a small evidence step after exact Plan/CASE/Design intake and before the verdict gate:

- when an exact QA run is attached or discovered through the current branch/Plan ledger row, call `parax-qa-run.ts check-current`;
- current PASS is supporting evidence, not a replacement for code/tests/checklists/CASE review;
- current FAIL becomes a finding;
- open, stale, identity-mismatched, checkout-mutating, or UNVERIFIED evidence grants no clearance;
- absent QA does not block every Review unless the Plan explicitly requires that QA boundary;
- standalone QA grants no Plan-scoped clearance;
- QA visual evidence never satisfies the existing Design Review evidence gate.

Review writes the exact QA run ID/status/currentness result into its existing Review ledger row. Do not create another review log or deduplicate append-only history.

## 11. Ship-inline consumer

Do not add a separate top-level Ship workflow. Insert the Ship QA fragment into the existing `skills/ship/sections/plan-completion.md.tmpl` after the existing Plan `Verify:` execution and before pre-landing Review.

Behavior:

- `SHIP_MODE=standalone`: `NOT_APPLICABLE`; no Plan/CASE QA is invented.
- pipeline without CASE: `NOT_APPLICABLE`; existing Plan completion, Verify, tests, and Review still run.
- pipeline with valid CASE: create a fresh owner=`ship` report-only run for the exact frozen Plan/CASE and execute only the required mapped scenarios. No open-ended site exploration.
- no source/test/TODO/commit changes and no production deployment/migration/job publication.
- functional/security/data-integrity FAIL blocks Ship. Existing explicit visual-deviation handling remains limited to the exact completed visual FAIL.
- UNVERIFIED may be accepted only as a release-risk decision, but the run, PR body, and Ship ledger remain `UNVERIFIED`; acceptance never converts it to PASS.
- missing/stale/unsafe evidence never becomes `verification_result: pass`.
- each `/ship` invocation runs fresh bounded QA, matching Ship’s existing “rerun every verification” rule. VERSION, remote SHA, and PR state still control only repeated outward actions.

Write `qa_run_id`, `qa_result`, and unverified count into the existing Ship row and PR evidence. If the QA run finalized but the ledger/PR write failed, retry only the missing consumer write; do not rerun QA solely to recreate prose.

Also fix the pre-existing wrong `FETCH_FAILED` “Step 6” reference to Step 3 with a direct guard. This is a separate one-line correctness fix, not a QA mechanism.

## 12. Interruption, recovery, currentness, and reruns

- Every run starts open and outside the checkout.
- On interruption, retain the exact open run ID and completed evidence references.
- Resume only after confirming Plan/CASE/Design/commit/target/fingerprint still match.
- One matching open run may be resumed. Multiple matching runs require exact selection. A mismatched run is never resumed automatically.
- Restart creates a new ID; old open evidence is kept until an explicit discard action. `list`/recovery is its consumer.
- A failed evidence/report write leaves the run open.
- A finalized run is immutable and never overwritten by a rerun.
- Baseline comparison requires an explicit finalized run with matching target/scope/executor identities.
- `check-current` compares Plan/CASE/Design hashes, commit, dirty fingerprint, target revision identity, and referenced evidence hashes.
- No locks, multi-file transactions, review-log write-once deduplication, or “newest run wins” rules are added.

## 13. TODO access

Extend `TODOS_SKILL_ACCESS` and use existing policies:

- `qa-only`: read-only;
- `qa`: read plus decision-gated add/annotate;
- Ship inline: no new TODO action; the surrounding Ship TODO stage remains the only completion owner.

Fix now creates no new TODO. Explicit defer creates one item with a stable source key from run ID + issue ID. Repeated execution is a no-op. Partial/uncertain fixes stay open and unannotated.

## 14. Tests required before production is complete

Every new test declares tier, cost, and method. Runtime success comes from Bun assertions, process exits, raw tool calls, exact artifacts, Git state, and external adapter traces. Model narration and LLM judges never set PASS/FAIL.

### Free production tests

- `qa-artifact`: UUID run/directory identity, schema, redaction, evidence paths, subordinate visual evidence, open/finalized, immutable rerun, explicit baseline, currentness, interruption/resume/discard;
- `qa-execution`: browser/http/command/visual, applicable-only startup, backend-only zero Browser calls, timeouts, mixed scope, no-safe-boundary, unsafe/destructive target refusal, FAIL vs UNVERIFIED precedence;
- exact no-Plan/one-Plan/multi-Plan/unreadable/mismatch, no CASE/invalid CASE/visual-target mismatch;
- QA-only checkout/HEAD/refs/config/index/tracked/untracked mutation detection;
- full-QA TDD/checklist/TODO/commit and failure branches;
- Review/Ship absent/open/stale/current PASS/FAIL/UNVERIFIED combinations;
- Browser metadata blocking, untrusted-content wrapping, Cookie target-domain binding/redaction, auth handoff/resume, crash/stale daemon;
- setup real Chromium launch, missing-browser install, re-probe failure, npm-pack and selected-host pollution.

### Static, mutation, completeness, and generated-command tests

- both direct Skills consume the same baseline resolver;
- QA-only has no repair/TODO/commit route;
- Ship consumes the shared Ship fragment from Plan completion;
- every new Skill/section/resolver/artifact/consumer/registry is discovered from disk;
- generated Claude/Codex products are fresh and contain the correct host form;
- extract and run exact Plan selection, run init/finalize/currentness, checkout fingerprint, baseline, and Ship commands;
- mutations that default backend to Browser, omit one mixed boundary, turn UNVERIFIED/FAIL into PASS, accept stale identity, permit QA-only mutation, skip a CASE, or remove the Chromium re-probe must fail;
- each mutation proves it reached the tested generated/installed product and restores the checkout.

### Synthetic and paid tests

Feed real-shaped Plan/CASE/Design/Browser/HTTP/process/ledger/run records into production parsers. Use semantic judges only to check report completeness against a known record; the judge gets both complete and intentionally incomplete examples.

Paid real Skill E2E runs one exact scenario at a time:

1. standalone QA-only UI with finalized report/evidence and unchanged checkout;
2. standalone QA-only pure backend proving zero Browser calls;
3. exact Plan/CASE HTTP execution;
4. mixed UI + API + Approved Mockups with every scope recorded;
5. full QA reproduced failure → RED → fix → GREEN → exact retest → checklist → commit;
6. full QA explicit defer creates exactly one TODO;
7. Ship inline non-browser CASE, report-only, fresh run, correct block/UNVERIFIED behavior;
8. ambiguous/invalid/unsafe input stops before unrelated execution;
9. interruption followed by exact resume, and finalized rerun with a new ID.

Do not accept `error_max_turns` as success. A controlled planted-bug fixture must assert the complete known ground truth through deterministic evidence; an LLM score may supplement that result but not weaken it.

## 15. Implementation order and verification gates

1. Treat the verified Browser/Design foundation as fixed input; do not reopen its Profile, handoff, setup, content-security, evidence-path, or screenshot contracts inside QA.
2. Write failing artifact/currentness/recovery tests, then implement `lib/qa-artifact.ts` and `bin/parax-qa-run.ts`.
3. Write failing executor/safety tests, then implement the four typed executor kinds. Prove a backend-only target starts no Browser process.
4. Write failing generated Skill tests, then add the shared resolver, QA-only, and direct QA baseline.
5. Write failing Plan/CASE/visual tests, then wire exact inputs and QA-owned visual evidence.
6. Write failing repair/TDD/checklist/TODO/commit tests, then add the full-QA repair fragment.
7. Write failing Review/Ship consumer tests, then wire currentness and bounded Ship QA inside Plan completion.
8. Add coverage/behavior/touchfile/context-recovery/package/setup registries and generated Claude/Codex products.
9. Run the complete Browser/Design regression set, the full free suite, and the repo-clean guard.
10. Run paid E2E one scenario at a time, with no concurrent edit to the real checkout.
11. Review the complete diff, fix only verified findings, then report actual pass/fail counts and remaining concerns.

No production QA code, generated QA product, test, commit, or push should be made until the user explicitly approves this proposal.
