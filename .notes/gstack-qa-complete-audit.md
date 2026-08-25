# gstack QA Complete Business Audit

> Fact-only audit. This file records verified gstack behavior, runtime wiring, artifacts, tests, and limitations. It contains no ParaX implementation recommendation.

## Audit boundary and method

The audit followed the complete business path from `/qa` and `/qa-only` through template generation, shared resolvers, Browse runtime, setup, test-plan inputs, reports, TODOs, Review/Ship consumers, and tests. Candidate files were paired by content and call/data flow rather than filename. The QA templates, generated Skills, Browse CLI/server/command manager and direct dependencies, setup/install path, artifact producers/consumers, and QA/Browse tests were read and traced.

## 1. Business entries

- `/qa-only` is browser QA that reports but does not repair source. Its generated product still has Bash, Read, Write, AskUserQuestion, and WebSearch; the no-fix contract is prose/tool-boundary behavior, not a proof that the checkout cannot change (`qa-only/SKILL.md.tmpl:113`).
- `/qa` runs the same browser baseline, then triages, fixes, retests, creates regression protection, commits, writes the final report, and handles deferred TODO work (`qa/SKILL.md.tmpl`).
- Both accept an explicit URL and otherwise derive browser scope from the branch/application.
- gstack deliberately defines this business as browser-only. The generated `/qa` rule says browser use is mandatory even for changes with no obvious UI (`qa/SKILL.md:1429-1431`). That is an upstream product fact, not a rule ParaX should inherit for pure backend work.

## 2. Shared generated Skill skeleton

Both templates use shared generated mechanisms rather than duplicating the baseline:

- `BROWSE_SETUP` (`qa/SKILL.md.tmpl:89`, `qa-only/SKILL.md.tmpl:48`);
- `TEST_BOOTSTRAP` for full QA (`qa/SKILL.md.tmpl:93`);
- `QA_METHODOLOGY` (`qa/SKILL.md.tmpl:122`, `qa-only/SKILL.md.tmpl:76`);
- shared preamble, base-branch/project context, learning, and generated host products.

`scripts/resolvers/utility.ts:89` produces the shared QA methodology, and `scripts/resolvers/index.ts:50` registers `QA_METHODOLOGY`. The shared section owns the browser-depth modes, authentication, exploration, issue evidence, scoring, and Phase 1-6. Full `/qa` adds its repair phases after that common boundary.

The shared browser-depth modes are diff-aware, full, quick, and explicit-baseline regression. Full `/qa` separately uses repair-depth/severity choices. The reference uses “quick” for two different decisions, so its naming is ambiguous even though the mechanisms are different.

## 3. Browse runtime used by QA

### CLI and daemon

`browse/src/cli.ts:404` resolves or starts one persistent project Browse server. It reads the state path, validates process/health/config, starts a background server when absent or stale, sends an authenticated HTTP command, and prints the response. `BROWSE_STATE_FILE` is accepted at `browse/src/cli.ts:322` for isolation/tests.

The server dispatches read, write, and meta commands from `browse/src/commands.ts`. QA uses real Playwright/Chromium behavior through navigation, accessibility snapshots and refs, clicks/fills, console/network capture, screenshots, responsive capture, tabs, cookies/storage, and handoff/resume. Per-tab refs live in `TabSession`; navigation clears them, and stale ref use fails with guidance to take another snapshot.

`browse/src/browser-manager.ts:149` owns Chromium contexts/tabs/profile state. `resolveDisconnectCause` at `browse/src/browser-manager.ts:93` distinguishes clean exit from crash/kill so the daemon does not report a browser crash as a successful shutdown.

### Safety and trust boundaries

- Navigation validation blocks unsafe schemes and cloud metadata targets while still allowing localhost/private QA targets (`browse/src/url-validation.ts:11`).
- Path authorization resolves symlinks and confines reads/writes to cwd and temp (`browse/src/path-security.ts`).
- Cookie/storage outputs are redacted.
- Page content is wrapped as untrusted data (`browse/src/content-security.ts:228`), hidden/ARIA injection is detected, forged envelope sentinels are escaped, and exfiltration-domain filters are available.
- Screenshots whose longest edge is too large are downscaled before model consumption.
- Browser commands and failures are recorded in an append-only Browse audit file; audit-write failure does not falsify command success.

### Persistence and abnormal states

Browse persists daemon state plus browser profile/session data and keeps bounded console/network/dialog buffers. It covers stale state, dead process restart, version/config mismatch, browser disconnect/crash, context recreation, stale refs, missing state snapshots, invalid paths/URLs, and user-assisted headed handoff/resume.

A verified upstream side effect matters for report-only QA: `ensureStateDir` appends `.gstack/` to the checkout’s `.gitignore` when absent (`browse/src/config.ts:85-104`). Therefore “QA-only made no checkout change” cannot be proved only by banning Edit.

## 4. Setup and installation

`setup:252` probes for a usable Playwright browser. When missing, setup explicitly installs Chromium (`setup:480`) and verifies it again. Setup also builds Browse/generated host products and installs the QA runtime assets.

- Claude installs discovered Skills and section files.
- Codex/OpenCode receive host-generated or copied runtime products rather than reading only Claude source templates.
- QA report templates and issue taxonomy are runtime dependencies, not repository-only notes.

## 5. Optional test-plan input

QA treats a test plan as optional context. Verified producers are:

- engineering review: `*-eng-review-test-plan-<timestamp>.md`;
- Ship coverage audit: `*-ship-test-plan-<timestamp>.md`.

QA searches `~/.gstack/projects/` for a recent `*-test-plan-*.md` and otherwise falls back to conversation context/diff exploration. The selection is heuristic and time-based. It does not prove exact Plan identity, branch relevance, content shape, or currentness.

## 6. Execution and outputs

The shared browser baseline authenticates, maps the application, explores selected pages/interactions/states, captures console/network/visual evidence, records issues as they are found, and computes a health score.

`/qa-only` stops after report production. `/qa` continues through severity/tier triage, minimal source repair, same-state browser retest, regression-test creation, final browser QA, final report, and deferred TODO handling.

The default output family is `.gstack/qa-reports/`:

- Markdown report;
- screenshots;
- `baseline.json` for explicit regression comparison;
- issue/fix/regression evidence;
- full-QA TODO effects.

These are mainly prose/path contracts. There is no machine QA lifecycle comparable to ParaX Design artifacts: no immutable run identity, open/finalized state, exact Plan/CASE/Design hashes, commit/dirty binding, or `check-current` command.

## 7. Consumers

| Produced item | Verified consumer | Result |
|---|---|---|
| Shared QA methodology | `/qa`, `/qa-only` | Live, two consumers |
| Browse setup/runtime | QA Skills and other browser Skills | Live |
| Test bootstrap | full `/qa` and other testing workflows | Live |
| Engineering/Ship test plan | later QA invocation | Live but heuristically selected |
| Report/screenshots | user | Human-facing |
| Baseline | explicit regression invocation | Live, no currentness protocol |
| Regression tests | project test suite, later review/Ship | Live source artifacts |
| Deferred TODO | later work and Ship | Full QA only |
| Bounded report-only QA in Ship | Ship completion result/PR summary | Live |

Review does not consume a QA run identity or enforce QA report currentness. Ship reads `/qa-only` inline for bounded Plan verification; it does not run full repair QA.

## 8. Defensive behavior and verified gaps

Verified production branches include missing Browse/Bun/Chromium, auth/cookie/form/2FA paths, no test framework and bootstrap failure/revert, missing optional test plan, stale daemon/ref, browser crash/restart, invalid URL/path, no Ship server, unreadable QA-only Skill, repair/retest failure, and the four browser-depth modes.

Verified limitations:

1. QA is universally browser-only, so it cannot directly prove an internal backend/worker/library/migration boundary with no browser-observable effect.
2. Test-plan selection is mtime/recent-file based.
3. Report/baseline artifacts have no finalization/currentness protocol.
4. Ship may skip QA when no development server or readable QA-only Skill exists.
5. Browse startup can mutate `.gitignore` even during report-only QA.
6. Much of issue/report lifecycle remains natural-language behavior rather than a machine contract.

## 9. What the tests actually prove

The repository uses multiple validation types: static/structural guards, mutation guards, disk-derived completeness, real execution of prose commands, synthetic inputs through production logic, generated-product checks, LLM judges for semantics, and paid real-agent E2E.

Important QA-specific facts:

- `/qa quick` accepts both `success` and `error_max_turns`, and Browse errors are logged as non-fatal (`test/skill-e2e.test.ts:419-445`). It does not by itself prove a finalized report or complete run.
- QA-only asserts no Edit call and no tracked `M` status, but that is weaker than a full checkout/HEAD/staged/untracked mutation proof (`test/skill-e2e.test.ts:1235`).
- The fix-loop test requires a new commit and Edit use, but does not prove every intended browser/fix/regression/report invariant (`test/skill-e2e.test.ts:1354`).
- Bootstrap mainly proves the requested test setup/commit outcome (`test/skill-e2e.test.ts:2603`).
- Planted-bug tests accept partial reports, require only 2 of 5 planted bugs, and use a concise direct Browse prompt rather than the complete production QA Skill. They test bug-finding capability, not the whole Skill contract.
- The LLM judge rates workflow prose/rubric and explicitly checks the browser-only anti-refusal behavior (`test/skill-llm-eval.test.ts:264-402`). A judge score never executes QA or determines runtime PASS/FAIL.
- Browse unit/integration tests strongly cover commands, screenshots, stale refs, daemon restart, crash classification, paths/URLs/auth/content security, and handoff. They do not close the QA report/currentness gaps above.

Therefore gstack provides a proven browser QA skeleton and validation playbook, but not ParaX’s exact Plan/CASE identity, scope-aware non-browser execution, executable visual currentness, or immutable QA-run evidence.
