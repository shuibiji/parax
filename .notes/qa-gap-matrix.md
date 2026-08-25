# QA Gap Matrix

> Verified mapping by business action. “Required result” is a proposal input, not approved implementation.

| Business action | gstack mechanism | Current ParaX mechanism | Required result if approved |
|---|---|---|---|
| Report-only QA | Separate `/qa-only`; shared browser baseline; no repair | Missing | Add independent QA-only Skill using the shared QA baseline and executable mutation guard |
| Repair QA | Separate `/qa`; baseline then repair/retest/regression/report/TODO | Missing; TDD/checklists/TODO already exist | Add full QA and connect only its repair phase to existing write-time mechanisms |
| Direct execution | URL or diff-aware browser QA; no Plan prerequisite | Exact optional Plan policies and standalone operational modes | Direct QA/QA-only must work without Plan; exact Plan remains optional context |
| Plan selection | Recent optional test-plan by mtime | Exact active/user path, safe locator, ambiguity/mismatch block | Use the exact Plan; never add the mtime selector |
| CASE execution | No CASE concept | Embedded validated Given/When/Then plus exact visual targets | Map each required CASE to its real executable boundary; CASE never narrows the Plan |
| Browser executor | Persistent real Browse with content-security and setup | Aligned local runtime: shared default Profile, explicit override, project daemon/log state, content security, handoff, bounded logs, setup probe | Reuse it only for browser-observable scope; copy only bounded referenced evidence into the QA run |
| Non-browser executor | Not supported by upstream QA | Real project tests/commands exist, but no QA mapping | Add typed UI, HTTP/RPC, service, worker, CLI, library, migration, and mixed-scope mapping |
| Unsafe targets | gstack blocks metadata/schemes and marks page content untrusted | Metadata aliases/encodings/DNS and unsafe schemes are blocked; page reads are untrusted-envelope wrapped | Reuse these Browser guards and add equivalent safety decisions for HTTP/command executors |
| Authentication | Persistent profile, cookie/form login, handoff/resume | Shared persistent Profile, current-target Cookie import, headed handoff/resume with rollback | QA invokes handoff only for an actually blocked browser step and never transports credential bytes |
| Chromium installation | Setup launch-probes, installs Chromium, re-probes | Explicit selected-host setup performs launch probe/install/re-probe; no `postinstall` | Reuse the existing setup prerequisite; add no QA-specific installer branch |
| Visual evidence | Screenshots/model inspection with weak run identity | Exact PASS/FAIL/UNVERIFIED plus Plan/CASE/Design/commit currentness | Create QA-owned comparison only for mapped Approved Mockups; never reuse Design PASS as QA PASS |
| Test bootstrap | Shared generated bootstrap | TDD and Ship bootstrap/test discovery | Reuse real project commands; do not duplicate framework rules in QA |
| Repair discipline | Minimal repair, retest, regression, commits | TDD, write-time checklists, failure triage | Require executable reproduction before repair; run exact/adjacent/final checks and preserve commit identity |
| TODO | Full QA writes; QA-only does not | Canonical explicit-decision lifecycle; Ship-only completion | QA-only read-only; full QA adds only explicitly deferred reproduced work and annotates proven fixes |
| QA artifact | Report/screenshots/baseline with weak identity | Strong Design artifact/currentness patterns | Add one finalized QA run authority plus human report/evidence, with exact consumers |
| Review consumer | No machine QA currentness gate | Plan/CASE/checklist/Design gates, no QA reader | Attached QA evidence is checked when applicable; absent QA is not a universal Review blocker |
| Ship consumer | Bounded inline `/qa-only` for Plan verification | Frozen Plan mode, Verify commands, CASE review, tests, visual gate | Add bounded report-only CASE QA after existing Verify logic; never rerun locator or repair source |
| Shared resolver | `QA_METHODOLOGY` consumed by both Skills | Central resolver registry and host variants | Add one baseline source plus explicit repair/Ship additions; unknown variants fail build |
| Dynamic build | Template discovery, resolvers, sections, generated hosts | Same mechanism | Add templates/sections/resolver only; preserve Claude carved sections and Codex inline output |
| Installation | Generated Skills/runtime assets installed per host | Explicit selected-host setup, durable runtime, and verified Browser prerequisite | Let normal discovery install QA; add no QA-specific runtime or Browser setup branch |
| Interruption/rerun | Weak report/baseline recovery | Existing staged/atomic artifact and per-stage recovery patterns | Open QA runs never satisfy consumers; explicit same-identity resume or new-run restart; finalized runs are not overwritten |
| Runtime result | Browser/model prose contributes heavily | Tests/process exits already decide existing gates | PASS/FAIL/UNVERIFIED must come from typed assertions and exits; model prose only explains |
| Validation | Static, command, synthetic, LLM, E2E layers | Same layers plus mutation/completeness registries | Apply method by artifact type and verify direct, Plan/CASE, Ship, abnormal, recovery, and install flows |
