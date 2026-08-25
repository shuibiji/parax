# Design and TODOS Implementation Plan

> Status: completed historical Design/TODO implementation plan. Its original Phase 2 project-scoped Browser Profile and disk-session design was superseded by the verified gstack-aligned contract in `.notes/browser-design-alignment-audit.md`; the current Browser paths and recovery rules below have been updated to that final contract.
>
> Evidence sources: `.notes/design-mechanism-alignment-audit.md`, `.notes/design-browser-pretext-audit.md`, `.notes/design-workflow-proposal.md`, `.notes/todos-mechanism-alignment-audit.md`, the complete current ParaX source paths named below, and the complete gstack source/test ledgers recorded in those audits.
>
> Rule: no step may be implemented from an 【未读·推理】 claim. No claim in the executable steps below is marked that way.

## 1. Success criteria

The work is complete only when all of the following are true:

1. The current development chain remains valid:
   `plan → autoplan → plan-case → implement → review → ship`.
2. Required-plan Skills still stop on `NO_PLAN` and direct users to `/plan`; `plan`, `implement`, `review`, and `ship` keep their established standalone behavior.
3. `TODOS.md` is one root shared backlog with canonical structure, real writes, stable rerun identity, conservative Ship completion, and no duplicate or producer-only metadata.
4. `design-consultation`, `design-shotgun`, `design-html`, and `design-review` exist as standalone Tier 2 Skills; `design-review-lite` exists only as a conditional Ship section.
5. `plan-design-review` remains the only Design review automatically executed by Autoplan; it reuses shared mechanisms without invoking the standalone Skills.
6. Every Design artifact has a named producer and consumer. Metadata JSON is read by production code or a later Skill, not merely written.
7. Design and future QA use one local browser chain:
   `Skill → ParaX browser CLI → local daemon → stable Playwright → Chromium`.
8. The local browser uses one shared default Profile with an explicit absolute override; Cookies, localStorage, and IndexedDB persist natively, project daemon/log state stays isolated, live tabs/sessionStorage survive commands and headed handoff in memory, and no Browser session sidecar stores them.
9. Pretext `0.0.8` is pinned, built offline, licensed, inlined into standalone HTML, and tested in a real browser at 375/768/1024/1440 widths.
10. Claude and Codex generated products, setup, npm pack, doctor/repair/uninstall, generated-product freshness, registries, touchfiles, size baselines, free tests, paid tests, and LLM judges all cover the new behavior.
11. Tests prove file/process/browser side effects. A model saying it acted is not evidence.
12. No test or smoke command modifies the real HOME, browser Profile, credentials, current checkout refs, HEAD, branch, tracked bytes, or unrelated untracked bytes.

## 2. Non-goals

- No iOS Design Skill.
- No gbrain, Side Panel, pair-agent, terminal agent, browser/domain Skill marketplace, tunnel, remote browser, or remote session product.
- No direct OpenAI key store or provider model ID.
- No `postinstall`.
- No plan lock, TODO lock, multi-file transaction, cross-file consistency protocol, or review-log dedupe layer.
- No automatic application-code edit from `design-html`; application integration remains an `implement` action.
- No root TODO write from `qa-only`, `design-shotgun`, `design-html`, `design-consultation`, CASE, TDD, BDD, checklist, context, tool, freeze, learning, tuning, or upgrade Skills.

## 3. Phase 0: baseline and red-test map

### 3.1 Record the baseline

Before production edits:

- record `git status --short`, current HEAD, `bun run skill:check`, `bun run typecheck`, and the free test count;
- run commands that can write `~/.parax` only with a temporary `HOME`;
- do not run paid E2E while editing the real checkout;
- record current package contents with `npm pack --dry-run --json`;
- record both host dry-runs:
  `PARAX_HOST=claude bun scripts/gen-skill-docs.ts --dry-run` and
  `PARAX_HOST=codex bun scripts/gen-skill-docs.ts --dry-run`.

### 3.2 Add tests before implementation

Create the test files named in Phases 4, 6, and 8 first. Each initial test must fail for the intended missing behavior, not for fixture/setup errors. For every mutation test:

- assert the anchor is unique;
- assert the mutation reached the generated/runtime product;
- use `try/finally` restoration;
- verify final git status against the recorded baseline.

## 4. Phase 1: shared TODOS.md artifact

### 4.1 Production implementation

Create `lib/todos-artifact.ts` as the only machine implementation of canonical TODO structure.

It must:

- parse Markdown outside fenced code blocks;
- require one `# TODOS` heading and one final `## Completed` section for canonical files;
- parse H2 components and H3 items;
- require `What`, `Why`, `Context`, `Effort`, and `Priority` on open items;
- accept optional `Depends on` and `Blocked by`;
- validate P0-P4 and S/M/L/XL;
- preserve unknown user prose and optional fields byte-for-byte where no operation touches them;
- assign new ParaX items a hidden `parax-todo-id` marker derived from component plus stable source key;
- add-or-update one item by marker;
- make an identical rerun a no-op;
- annotate an open item as fixed/pending ship without moving it;
- move a precisely identified open item to `## Completed` while preserving its content;
- append only `**Completed:** vX.Y.Z (YYYY-MM-DD)` using UTC date;
- report open/completed counts and priority distribution;
- classify files as `missing`, `canonical`, `disorganized`, or `invalid`;
- refuse to rewrite `disorganized` or `invalid` files automatically;
- use one staged file plus one rename for each changed target.

Create `bin/parax-todos.ts` with these commands:

```text
check
add
annotate-fixed
complete
replace
stats
```

Inputs must be argv-safe or JSON-stdin based, schema-validated, and must never infer a target outside the current repository root. `add` may create a missing file because the calling workflow already owns the user Add/Defer decision. `complete` requires an exact item ID and npm-compatible `X.Y.Z` version. For a disorganized file, Ship first asks whether to prepare a reorganization. If approved, the model writes a separate staged canonical file while preserving every item and prose block, shows the exact old→staged diff, and asks a second confirmation for that concrete replacement. Only then may `replace` validate the staged file and atomically replace the target. Decline, staging failure, or validation failure leaves the original byte-for-byte unchanged.

Create `scripts/resolvers/gen-todos-policy.ts` with explicit modes:

```text
read
add
maintain
```

The generated prose must distinguish:

- read-only missing-file skip;
- explicit Add/Defer authorizing file creation;
- disorganized-file handling requires the prepare decision, staged-file validation, exact diff display, second replacement approval, and `replace`;
- Design/QA fixed annotation from Ship completion;
- Ship conservative completion and summary.

Create the host-neutral canonical reference from the same source of truth as the parser:

```text
docs/TODOS-format.md
```

The final fence must be balanced. The reference must use only `vX.Y.Z`.

### 4.2 Existing business wiring

Register `{{TODOS_POLICY:<mode>}}` in `scripts/resolvers/index.ts`.

Modify these current source paths:

- `skills/plan/sections/plan-writing.md.tmpl`: read relevant backlog context and make outside-voice “Record” execute `parax-todos add`.
- `skills/plan-review/sections/review-sections.md.tmpl`: read related items; each Add decision writes one canonical item.
- `skills/plan-eng-review/sections/review-sections.md.tmpl`: read blockers/opportunities; each Add decision writes one item.
- `skills/plan-design-review/SKILL.md.tmpl` and `skills/plan-design-review/sections/review-sections.md.tmpl`: read design-related items and write only approved design debt.
- `skills/autoplan/SKILL.md.tmpl`: read at intake, collect only phase decisions that actually deferred an item, write them once after phase aggregation, and report exact results.
- `scripts/resolvers/gen-outside-voice.ts`: replace the fake D option with a real post-selection branch using the shared policy.
- `scripts/resolvers/gen-review-completion-audit.ts`: replace single-line checkbox writes with canonical `add` commands and stable source keys.
- `scripts/resolvers/gen-review-scope-drift.ts`: keep its read-only intent fallback, but verify it reads canonical items without treating `## Completed` entries as open intent.
- `scripts/resolvers/gen-test-failure-triage.ts`: replace “standard header” prose with the shared P0 command and full fields; keep the existing consumers in `skills/implement/SKILL.md.tmpl`, `skills/review/SKILL.md.tmpl`, and `skills/ship/sections/tests.md.tmpl` on one identical resolver output.
- `skills/review/SKILL.md.tmpl`: keep read/cross-reference behavior; use the shared writer only after an explicit P1/P0 defer choice; never complete items.
- `skills/ship/SKILL.md.tmpl` and a new carved section `skills/ship/sections/todos.md.tmpl`: add missing/create, disorganized/reorganize permission, conservative completion, remaining count, and PR-body summary. Add the section to `skills/ship/sections/manifest.json` in the verified execution order.

Do not add TODO behavior to the other current Skills.

### 4.3 Free tests

Create:

- `test/todos-artifact.test.ts`: parse, create, field validation, fenced headings, CRLF, Unicode dynamic content, preserve unknown prose, priority ordering, source-key marker, no-op rerun, update, fixed annotation, completion, counts, malformed refusal, and failed-write preservation.
- `test/todos-cli.test.ts`: real subprocess commands in a temporary repository, target-path containment, JSON validation, approved staged `replace`, failed/declined replacement preservation, and exit codes.
- `test/todos-policy.test.ts`: exact policy modes, action order, three-part version, no fake Add branch, and read-only exclusions.
- `test/todos-prose-commands.test.ts`: extract generated Claude and Codex commands and run the same command body against a temporary repository.
- `test/todos-skill-matrix.test.ts`: derive all production Skills and require one registry classification of read/write/ignore; mutation removes one classification and must fail.
- `test/todos-workflow-contract.test.ts`: Autoplan aggregation, review P1, failure P0, Ship missing/disorganized/complete/uncertain/rerun, and PR summary using synthetic production-shaped records; use the real three-part output contract from `bin/parax-next-version.ts` rather than a hand-written version fixture.
- `test/todos-format-generation.test.ts`: generated reference freshness, balanced fences, parser/reference field agreement, npm inclusion, and both host access paths.

### 4.4 Paid tests

Create `test/skill-e2e-todos.test.ts` with exact isolated scenarios, run one at a time:

1. `plan-review` Add writes a real item; rerun does not duplicate.
2. Autoplan writes only decisions marked defer and summarizes the same IDs.
3. `plan-design-review` reads an existing design item and writes one approved design debt item.
4. `review` P1 writes; Stop/Drop do not.
5. Ship creates only after approval; for a disorganized fixture it prepares a staged lossless reorganization, shows the diff, replaces only after the second approval, and preserves the original on decline; for canonical input it completes only a clearly matched item, leaves an uncertain item open, and reruns without duplication.
6. P0 test triage writes all canonical fields.

The behavior registry must point to the exact test names and side effects.

## 5. Phase 2: local browser runtime

### 5.1 Dependencies and paths

Modify `package.json` and `bun.lock`:

- add runtime dependency `playwright` pinned to the audited stable `1.58.2`, not `@playwright/cli` and not an alpha release;
- add `@chenglou/pretext` pinned to `0.0.8` in Phase 7;
- do not add a postinstall script.

Use one shared default Profile plus project-isolated daemon/log state, rooted at `PARAX_STATE_ROOT` when explicitly set for tests and otherwise at the production `~/.parax` location:

```text
~/.parax/chromium-profile/
~/.parax/chromium-profile/.parax-profile.lock
~/.parax/projects/<slug>/browser/daemon.json
~/.parax/projects/<slug>/browser/browser.log
~/.parax/projects/<slug>/browser/{console,network,dialog,audit}.jsonl
```

An explicit absolute `--profile`/`PARAX_CHROMIUM_PROFILE` selects another Profile. ParaX never copies or deletes a legacy project Profile automatically. Profile data can be reused across projects; daemon state, logs, screenshots, and Design audit evidence remain project-scoped. There is no Browser `session.json`.

### 5.2 Production files

Create `lib/browser-state.ts`:

- validated project daemon-state writes;
- shared-default/explicit Profile resolution;
- PID and command-marker identity;
- stale daemon-state cleanup;
- Profile-path lock ownership, stale-lock recovery, and guarded Chromium singleton cleanup;
- project daemon/log paths derived from the production slug helper and explicit state root.

Create `lib/browser-manager.ts`:

- launch one Playwright persistent Chromium context for the resolved shared-default or explicit Profile;
- headed/headless modes and in-memory handoff/resume for user-completed browser steps;
- optional explicit local Chrome executable/CDP endpoint only when requested;
- rebuild live tabs from the context rather than a disk session sidecar;
- preserve Cookies, localStorage, IndexedDB, history, and other Profile data through Chromium's persistent context;
- keep sessionStorage across commands and handoff while the daemon lives, but never serialize Cookie/storage values into logs, reports, or CLI metadata;
- expose navigation/history/reload/load-HTML, text/HTML/links/forms/accessibility/CSS/attributes/state reads, JavaScript, click/fill/select/hover/type/press/scroll/wait, Console/network/performance/dialog inspection, Cookie/storage/header/user-agent operations, upload/download, viewport, screenshot/responsive capture, tabs, Cookie import, and handoff/resume/state;
- recover from browser disconnect once by relaunching the same resolved Profile;
- envelope page-derived content as untrusted, bind Cookie import to the current target, and never log Cookie values, storage values, authorization headers, or form secrets.

Create `lib/browser-commands.ts`:

- strict request/response schemas for the retained local command surface;
- accessibility snapshots that assign stable page-scoped `@ref` handles used by click/fill/select/hover/type; navigation or a replaced document invalidates stale refs instead of targeting another element;
- selector and JavaScript size limits;
- screenshot, upload, download, and load-HTML file paths are restricted to the repository, explicit safe directories, or the current run/audit directory; screenshot viewport, clip, pixel, and output-byte limits match the audited gstack guard behavior;
- URL validation that allows normal local development URLs while rejecting unsupported dangerous schemes;
- bounded Console/network buffers and redaction;
- cookie/storage listing returns names and metadata with values redacted by default; a value-bearing read requires an explicit current-run user authorization and the Skill must not place it in a Plan, report, screenshot metadata, log, TODO, or Design artifact.

Create `lib/browser-daemon.ts`:

- bind only `127.0.0.1` on a random port;
- authenticate control and command requests;
- own BrowserManager lifecycle;
- health/version/status endpoints;
- one project daemon per Profile;
- body limits, idle shutdown, SIGTERM/SIGINT cleanup, stale process recovery, and log rotation;
- no terminal agent, tunnel, Side Panel, pair-agent, browser Skill, or remote session routes.

Create `lib/browser-daemon-client.ts`:

- attach to a healthy matching daemon;
- reject wrong runtime version or process identity;
- remove stale state and start exactly one replacement;
- bounded startup polling;
- send typed commands;
- status and force/non-force stop.

Create `bin/parax-browser.ts` with retained user/runtime commands:

```text
open
goto
back
forward
reload
load-html
text
html
links
forms
snapshot
accessibility
css
attrs
is
js
click
fill
select
hover
type
press
scroll
wait
console
network
cookies
storage
perf
dialog
viewport
screenshot
responsive
tabs
tab-new
tab-select
tab-close
cookie
cookie-import
header
useragent
upload
download
dialog-accept
dialog-dismiss
handoff
resume
state
status
restart
stop
daemon-run
```

CLI output is structured JSON for Skills, with concise human errors on stderr. It auto-starts the daemon on the first browser command. `status` never starts a daemon. `stop` refuses active work unless forced.

Every retained capability must have a current Design call site and acceptance test:

| Browser capability | Current Design consumer |
|---|---|
| daemon, shared/explicit Profile, Cookies/storage, restart, stale state | authenticated `design-review` reruns and `design-html` iteration without losing the selected login |
| live tabs and in-memory handoff state | multi-page Design review, prototype/reference comparison, and user-completed login/2FA/CAPTCHA |
| goto/back/forward/reload/wait/load-html | prototype preview and page/flow navigation |
| text/html/links/forms/accessibility/css/attrs/is/js | design system extraction, page audit, and rendered-content verification |
| click/fill/select/hover/type/press/scroll | interaction-flow and responsive-state review |
| Console/network/perf/dialog | broken interaction, loading, asset, runtime, and performance evidence in design-review |
| cookie/storage metadata, cookie import, header/useragent | explicit authenticated-page setup and device/content variation; values remain redacted without current-run authorization |
| upload/download/dialog handling | real interaction flows that contain file controls, exports, or browser dialogs |
| viewport/screenshot/responsive | comparison board, four-width HTML validation, before/after audit evidence |
| headed mode and explicit local Chrome/CDP | visible takeover and inspection when the user requests it |

`test/browser-cli.test.ts`, `test/browser-manager.test.ts`, and the paid `design-html`/`design-review` cases must identify these consumers. A command without one of these business assertions is removed rather than kept as speculative browser-product scope. Multi-profile selection, remote sessions, tunnels, Side Panel, pair-agent, terminal agent, browser/domain Skills, scrape/archive, and other product extensions remain excluded.

### 5.3 Setup and package wiring

Modify `hosts/claude.ts` and `hosts/codex.ts` so the declarative durable runtime asset list includes `package.json`, `assets`, `node_modules/playwright`, and `node_modules/playwright-core` in addition to each host's current assets. Pretext itself is not copied as a runtime package because Phase 4 produces the licensed offline asset; Playwright and playwright-core are copied because `bin/parax-browser.ts` must still resolve them after the original npm/npx source cache disappears.

Modify `setup.ts` so Claude and Codex both copy runtime assets from their `HostConfig.runtimeRoot` declarations. Remove the second hardcoded Claude-only asset list instead of adding a third dependency list. Copy dependencies before the Chromium probe, then:

1. after package/runtime validation, import Playwright from the installed durable runtime and really launch/close Chromium with an ephemeral probe Profile;
2. if launch fails because Chromium is absent, run the installed Playwright CLI to install only Chromium;
3. rerun the real launch probe;
4. fail setup with the actual probe/install reason if launch still fails;
5. preserve dry-run behavior without downloading or launching;
6. support both Claude and Codex setup paths through the same runtime.

Modify `bin/parax-doctor.ts` to report:

- dependency import;
- Chromium real launch availability using an ephemeral probe profile, never a project or user Profile;
- browser runtime files;
- stale daemon/profile-lock state without starting a browser.

Repair remains `setup --repair`; it reruns the same probe/install/reprobe. `bin/parax-uninstall.ts` keeps or removes `~/.parax` according to its existing `--keep-state` contract; no separate browser deletion path bypasses that choice.

The runtime stays in existing `bin/` and `lib/`, already included by `package.json`. Do not add a compiled top-level `browse/` tree merely to copy gstack file organization. The business contract and tests, not compilation style, are the parity boundary.

### 5.4 Free browser tests

Create:

- `test/browser-state.test.ts`: daemon schema/atomicity, PID identity, stale state/lock, shared Profile/project daemon paths, and no Browser session sidecar.
- `test/browser-manager.test.ts`: real isolated Chromium context, global Profile contention/native Cookies/storage/IndexedDB, live tabs, disconnect/relaunch, headed handoff/resume/rollback, viewport, untrusted content, bounded Console/network/dialog/audit logs, screenshot downscale, and Design evidence paths.
- `test/browser-daemon.test.ts`: real daemon startup/attach/race/version mismatch/stale PID/body limit/auth/idle/stop/crash recovery.
- `test/browser-cli.test.ts`: every command through a real subprocess and structured output.
- `test/browser-prose-commands.test.ts`: commands extracted from generated Design prose run against the real CLI.
- `test/browser-setup.test.ts`: stubbed missing/install fail/install success/reprobe branches plus one isolated real launch smoke; dry-run performs no installation.
- `test/browser-package.test.ts`: npm pack contains runtime; installed-package setup copies Playwright/core and assets into each owned durable runtime; after the fixture removes its original package/cache source, Claude and Codex products still resolve and execute the same CLI; repair restores a missing dependency directory and uninstall removes only the owned runtime while respecting `--keep-state`.
- `test/browser-security.test.ts`: scheme/path rejection, command/body limits, log/output redaction, capability token, Profile separation, and malicious payloads.

All real browser tests use temporary HOME/Profile/browser output and a local non-sensitive fixture server. Any browser installation performed by a test uses a temporary `PLAYWRIGHT_BROWSERS_PATH`; tests never download into or clean the real user cache.

## 6. Phase 3: shared Design artifacts

### 6.1 Extend the existing run artifact

Modify `lib/design-artifact.ts`:

- introduce a backward-readable session version with `kind: plan-review | consultation | shotgun | html`;
- record an exact input descriptor (`plan`, `approved-run`, `image`, `prototype`, or `description`) instead of selecting by mtime;
- keep Plan optional in the schema;
- preserve version-1 reads by normalizing absent `kind/input` without rewriting on read;
- keep existing image media validation, inspection status, feedback, approval, revision, and atomic writes;
- extend `approved.json` with exact input and kind while keeping existing plan-bound consumers readable;
- list validated project runs and approvals for explicit selector/history output, sorted for display but never auto-selecting the newest entry.

Modify `bin/parax-design.ts`:

- make `DESIGN_PLAN` optional for standalone kinds;
- require a valid `DESIGN_KIND` and exact input descriptor;
- keep current plan-bound invocation backward compatible;
- add `run list/show` for the selector/history consumed by shotgun and HTML;
- add commands for the artifact helpers below rather than allowing Skills to handwrite JSON.

### 6.2 DESIGN.md

Modify `lib/plan-artifact.ts` to parse, validate, replace, and read the unique `## Proposed DESIGN.md` and `## Approved Design Direction` sections outside code fences while preserving the existing Approved Mockups/run-marker contract.

Create `lib/design-system-artifact.ts`:

- parse and validate the fixed English heading structure;
- keep semantic body in the user's language;
- stage and atomically create/update the root `DESIGN.md` only after recorded approval;
- parse `## Proposed DESIGN.md` and `## Approved Design Direction` from the exact selected Plan;
- detect root/Plan proposal conflicts and return a conflict requiring user resolution;
- never silently overwrite an existing conflicting root file.

Add `parax-design system check/write` commands.

Consumers:

- `design-consultation` produces root or Plan proposal;
- `plan-design-review` reads root plus Plan proposal;
- `implement` materializes an approved Plan proposal before UI implementation;
- `design-shotgun`, `design-html`, `design-review`, and Ship lite read root;
- `design-review` can propose an update but only the shared writer applies it after approval.

### 6.3 Taste profile

Create `lib/design-taste.ts`:

- schema for fonts/colors/layouts/aesthetics evidence;
- source run IDs and timestamps;
- bounded history (50), decay, conflict detection, and migration from no file;
- project state path under `~/.parax/projects/<slug>/taste-profile.json`;
- update only after an approved direction.

Add `parax-design taste read/update` commands.

Consumers: `design-consultation` and `design-shotgun`; producer: their approved runs. No other Skill writes it.

### 6.4 Finalized prototype

Create `lib/design-finalized.ts`:

- validate exact source input and output type `html|tsx|svelte|vue`;
- import one staged prototype into the exact run directory;
- write `finalized.json` with run ID, source descriptor, output path, output type, Pretext version, and created time;
- reject output paths outside the run and reject missing/mismatched files;
- read, list, and resolve finalized metadata for `design-html` evolve, `implement`, and `design-review` without using mtime.

Selection rules are explicit:

- Plan-bound: only the exact selected Plan's referenced finalized/run identity is eligible; if it references none, continue without one.
- Standalone `design-html`: an exact user-supplied run/artifact wins; otherwise list all validated candidates and ask the user to choose, even when recommending a single candidate. Freeform description remains a separate explicit choice.
- Standalone `implement`: do not search automatically. Read finalized metadata only when the user asks to implement a prototype or supplies/selects its exact run; ordinary no-Plan implementation remains valid without Design artifacts.
- Standalone `design-review`: the URL/start command is required; finalized comparison is optional. Use only an exact supplied/selected run, ask among candidates, or record `no prototype comparison`. Never select the newest file.
- A missing Plan never changes one of these standalone routes into a required-plan failure.

Add `parax-design finalized write/read/list` commands.

### 6.5 Design audit

Create `lib/design-audit.ts`:

- create exact audit identity and directory;
- register viewport screenshots and report path;
- record compared Plan/mockup/finalized identities when present;
- finalize one audit summary consumed by review/ship dashboard;
- never mark browser work complete without registered screenshots and report.

Add `parax-design audit create/add-screenshot/finalize/read` commands.

### 6.6 Artifact tests

Create:

- `test/design-session-v2.test.ts`;
- `test/design-system-artifact.test.ts`;
- `test/design-taste.test.ts`;
- `test/design-finalized.test.ts`, including plan-bound, exact standalone, candidate-choice, ordinary standalone implement without Design, standalone review without comparison, and no-newest-file routes;
- `test/design-audit.test.ts`;
- extend `test/design-cli.test.ts`, `test/design-artifact.test.ts`, and `test/plan-design-review-consumption.test.ts` for backward reads and new consumers.

Each test must perform real write/read round trips and assert exact consumer identity.

### 6.7 Producer/consumer closure

| Artifact | Producers | Required consumers |
|---|---|---|
| root `TODOS.md` | approved Plan/review/design/test deferrals; Ship maintenance | planning context, review, design-review, Ship, future QA/Retro |
| browser Profile | Playwright persistent context | later browser daemon runs across projects using the same resolved Profile |
| live browser tab/handoff state | BrowserManager memory | current daemon commands and headed handoff/resume; no disk session artifact |
| root `DESIGN.md` | approved consultation or approved Plan proposal materialization | plan-design-review, shotgun, HTML, implement, full review, Ship lite |
| Plan `Proposed DESIGN.md` / direction | consultation Plan mode | plan-design-review and implement |
| variant images | imagegen plus media import | board, approval, HTML, implement/review when referenced |
| feedback / pending feedback | comparison board daemon | the calling consultation/plan-review/shotgun loop |
| `approved.json` | shared approval command | taste update, HTML, Plan writeback, selector/history |
| `taste-profile.json` | approved consultation/shotgun | later consultation and shotgun |
| `finalized.html` / framework output | design-html plus finalized writer | browser preview, evolve, implement, design-review |
| `finalized.json` | finalized writer | evolve, implement, design-review |
| audit screenshots/report/metadata | design-review plus audit commands | user report and review/ship dashboard |
| Design review log rows | plan/full/lite review | dashboard and Ship |
| offline Pretext asset/license | deterministic build | HTML finalization, npm/setup/package validation |

A terminal HTML/image/report is a valid human-facing final consumer. Every metadata JSON and state file must have a production machine reader named above.

## 7. Phase 4: Pretext offline runtime

Create `scripts/build-pretext.ts`:

- resolve exactly installed `@chenglou/pretext@0.0.8`;
- build/minify the audited browser entry into `assets/pretext/pretext.js`;
- prepend or accompany the required MIT notice;
- support `--dry-run` by comparing expected bytes without writing;
- fail on version mismatch or missing license/source;
- produce deterministic output.

Create:

```text
assets/pretext/pretext.js
docs/licenses/pretext-MIT.txt
```

Modify `package.json` build scripts and files list so the asset, notice, and generated freshness check ship in npm. No CDN fallback is allowed.

Create `lib/design-pretext.ts` to:

- report pinned runtime version;
- inline the bundled bytes into standalone finalized HTML;
- validate that finalized HTML contains the pinned offline runtime and no Pretext CDN URL.

Create `test/pretext-build.test.ts`, `test/pretext-package.test.ts`, and `test/pretext-layout.test.ts`. The layout test must use the production browser runtime and real generated HTML at 375/768/1024/1440 widths, asserting line wrapping, element height changes, card/chat-bubble sizing, editorial exclusion behavior, and relayout after text edits.

## 8. Phase 5: Design Skills and business wiring

### 8.1 Shared role-free resolvers

Refactor only the shared mechanism out of `scripts/resolvers/gen-plan-design-review.ts`; do not change the current plan review contract while extracting it.

Create:

- `scripts/resolvers/gen-design-runtime.ts`: host-aware imagegen, run/image/board/feedback/approval commands, inspection, unavailable/unchecked branches, standalone vs Plan-bound input.
- `scripts/resolvers/gen-design-system-policy.ts`: DESIGN.md read/propose/approve/write/conflict behavior.
- `scripts/resolvers/gen-design-html-policy.ts`: source selection, output staging/import, Pretext, browser preview, finalized consumers.
- `scripts/resolvers/gen-design-review-policy.ts`: real-page modes, browser actions, screenshots/report/fix/retest, TODO fixed/defer behavior.
- `scripts/resolvers/gen-design-review-lite.ts`: frontend-diff condition, static dimensions, Fix-First routing, full-review recommendation, review-log type.

Keep `gen-plan-design-review.ts` as the plan-review-specific mode wrapper if that avoids unrelated churn. Register every new resolver in `scripts/resolvers/index.ts`.

No resolver may introduce a person, role, expert, army, reviewer persona, or viewpoint. Keep the same business dimensions as named checks/passes.

Keep `lib/design-board.ts`, `lib/design-daemon.ts`, `lib/design-daemon-client.ts`, `lib/design-daemon-state.ts`, and `bin/parax-codex.ts imagegen` as the existing shared board/image foundation unless a new failing contract test proves a required extension. Extend `test/design-board.test.ts`, `test/design-feedback-roundtrip.test.ts`, and `test/plan-design-review-prose-commands.test.ts` to prove the four new Skills reuse the same production behavior rather than copying it.

### 8.2 `design-consultation`

Create:

```text
skills/design-consultation/SKILL.md.tmpl
skills/design-consultation/manifest.json
skills/design-consultation/sections/intake-and-system.md.tmpl
skills/design-consultation/sections/visual-and-publication.md.tmpl
```

Contract:

- Tier 2 preamble;
- standalone and Plan mode;
- reads project/product/UI context, root DESIGN, taste, and exact optional Plan;
- asks only real preference decisions;
- optional visual loop through shared runtime;
- root mode writes only after final approval;
- Plan mode writes only `Approved Design Direction` and `Proposed DESIGN.md` into the exact Plan;
- no TODO writes;
- recommends `design-shotgun` or `design-html` without invoking them.

### 8.3 `design-shotgun`

Create:

```text
skills/design-shotgun/SKILL.md.tmpl
skills/design-shotgun/manifest.json
skills/design-shotgun/sections/exploration.md.tmpl
skills/design-shotgun/sections/feedback-and-approval.md.tmpl
```

Contract:

- Tier 2 standalone;
- exact input selection, no newest-file inference;
- root DESIGN and taste read;
- N distinct confirmed directions;
- explicit spend confirmation;
- current Claude/Codex imagegen route;
- real inspection and board feedback/regenerate/remix;
- approval through shared artifact and taste update;
- Plan writeback only after a separate user choice;
- no TODO write and no application edit.

### 8.4 `design-html`

Create:

```text
skills/design-html/SKILL.md.tmpl
skills/design-html/manifest.json
skills/design-html/sections/source-and-generation.md.tmpl
skills/design-html/sections/preview-and-finalize.md.tmpl
```

Contract:

- Tier 2 standalone;
- one exact source among approved run, Approved Mockups, image, Plan, prototype, or description;
- multiple candidates require user selection;
- one page per run;
- explicit vanilla/framework choice after framework detection;
- offline Pretext for vanilla; dependency declaration only for framework output;
- real local browser preview and four-width validation;
- finalize only through shared artifact;
- read previous finalized metadata for evolve;
- recommend `implement` for application integration and `design-review` for comparison;
- no direct project-code or TODO write.

### 8.5 `design-review`

Create:

```text
skills/design-review/SKILL.md.tmpl
skills/design-review/manifest.json
skills/design-review/sections/intake-and-browser.md.tmpl
skills/design-review/sections/audit-and-fix.md.tmpl
skills/design-review/sections/report-and-followup.md.tmpl
```

Contract:

- Tier 2 standalone with a running real page;
- Plan optional; exact URL/start command required when absent;
- clean worktree for fix mode;
- Full, Quick, Deep, Diff-aware, Regression modes;
- First Impression, Design System Extraction, Page-by-Page Visual Audit, Interaction Flow, Cross-Page Consistency, Report/Scoring/Regression dimensions;
- real browser actions and responsive screenshots;
- source fixes only after issue confirmation, one issue per commit, before/after browser proof, regression tests when needed, and rollback on regression;
- report and screenshots registered through design audit artifact;
- DESIGN update only as a proposal followed by approved shared writer;
- existing TODO fixed annotation; new deferred findings only after per-item approval and canonical writer;
- report pointer consumed by review/ship dashboard.

### 8.6 Plan/Implement/Review/Ship integration

Modify:

- `skills/plan-design-review/SKILL.md.tmpl` and its sections: read root/proposed DESIGN, shared visual runtime, design TODO policy, and conditional recommendations; preserve required Plan and Autoplan inline modes.
- `skills/autoplan/SKILL.md.tmpl`: no automatic standalone Design calls; preserve only inline plan-design-review for UI scope.
- `skills/implement/SKILL.md.tmpl`: consume Proposed DESIGN with approved writer, exact Approved Mockups/run, and finalized metadata; standalone remains valid without any of them.
- `skills/review/SKILL.md.tmpl`: show exact full Design audit pointer when present; do not pretend static review ran a browser.
- `skills/ship/SKILL.md.tmpl` plus a carved Design section: run `design-review-lite` only for frontend diff, feed mechanical issues to Fix-First, recommend full Design review for visual judgment, and keep full/lite/plan ledger types separate.
- review dashboard resolver/output: display `plan-design-review`, `design-review`, and `design-review-lite` separately.

## 9. Phase 6: Design tests

### 9.1 Free tests

Create or extend:

- `test/design-skill-contract.test.ts`: standalone/inline/recommendation boundaries, missing input, role-free prose, required reads, and no forbidden automatic calls.
- `test/design-producer-consumer-matrix.test.ts`: every DESIGN/approved/taste/finalized/audit/TODO/review-log artifact has exact writers/readers; mutation removes one consumer and fails.
- `test/design-prose-commands.test.ts`: extract every Bash/Bun command from all four generated Skills and plan/lite sections, run production commands against temporary HOME/repository/browser fixtures.
- `test/design-system-consumption.test.ts`: consultation Plan proposal → plan review → implement root materialization.
- `test/design-shotgun-consumption.test.ts`: standalone run → board feedback → approval → taste → optional Plan writeback.
- `test/design-html-consumption.test.ts`: source selection → finalized output/metadata → evolve/implement/review reads.
- `test/design-review-consumption.test.ts`: browser screenshots/report → dashboard pointer; shared TODO CLI exact-marker fixed annotation plus per-item Add/Skip branches in standalone and Plan-bound modes; DESIGN proposal approval.
- `test/design-review-lite.test.ts`: frontend/non-frontend diff, mechanical vs visual split, ledger type, and checklist mutation.
- extend daemon/board/feedback tests for the new standalone kinds without duplicating the browser runtime tests.

### 9.2 Paid tests

Create exact one-scenario-at-a-time files or cases:

- `test/skill-e2e-design-consultation.test.ts`: new root system, update, Plan proposal, conflict.
- `test/skill-e2e-design-shotgun.test.ts`: standalone exact input, real imagegen, inspection, board feedback, approval, taste, optional Plan writeback.
- `test/skill-e2e-design-html.test.ts`: approved input, freeform input, evolve, real browser four-width behavior, finalized consumer.
- `test/skill-e2e-design-review.test.ts`: planted real visual/interaction problem, report-only and fix mode, source edit, before/after screenshot, regression test, commit, report, TODO, dashboard.
- `test/skill-e2e-design-artifact-consumers.test.ts`: Plan-bound finalized identity, standalone implement with an exact selected prototype, ordinary standalone implement with no Design read, standalone review with an exact selected comparison, and standalone review explicitly continuing without one.
- extend `test/skill-e2e-autoplan-ui-chain.test.ts`: shared runtime extraction did not change identity or phase behavior;
- extend `test/plan-design-review-autoplan.test.ts` and `test/skill-e2e-plan-design-review.test.ts`: current standalone/Autoplan/no-UI/recovery behavior remains intact;
- Ship lite scenario with a real frontend diff.

LLM judges must evaluate DESIGN and report semantic quality. Tool/model failure is fail/skip according to tier, never pass.

## 10. Phase 7: dynamic build, host, package, and completeness wiring

Modify `scripts/gen-skill-docs.ts`:

- dynamically discover the four new Skills as it already does;
- generate their Claude main/section products;
- inline sections correctly for Codex;
- generate and freshness-check host-neutral `docs/TODOS-format.md`;
- freshness-check Pretext asset through the build step;
- keep `llms.txt` host-neutral.

Keep `scripts/gen-llms-txt.ts` auto-discovery as the capability-index source; add a regression assertion rather than a four-name branch. Extend `test/skill-validation.test.ts` for the generated TODO reference, new Skill frontmatter/sections, and host path consistency.

Modify `scripts/skill-check.ts` to run `scripts/build-pretext.ts --dry-run` before the host document dry-runs so a stale or missing runtime asset fails the normal free gate without rewriting it.

Modify `scripts/resolvers/gen-preamble.ts` so its current consumer documentation and generated Tier 2 coverage include the four new Skills without introducing a Design-specific preamble.

Update current completeness sources, using their production-derived rules rather than hardcoded parallel lists where the code already supports derivation:

- `test/helpers/skill-behavior-registry.ts`;
- `test/helpers/skill-coverage-registry.ts` where applicable;
- `test/helpers/resolver-coverage-registry.ts`;
- `test/helpers/skill-decision-coverage.ts` if new decisions require registration;
- `test/helpers/carve-guard-checks.ts` / required reads for segmented Skills;
- `test/helpers/touchfiles.ts` with gate/periodic selection;
- consumer/acceptance matrices;
- parity/size baseline and override audit path;
- generated section manifests and order tests;
- preamble consumer assertions for four new Tier 2 Skills.

Modify `setup.ts`, `bin/parax-doctor.ts`, package scripts/files, and existing setup/package tests for browser/Pretext/TODO assets. Do not handwire four Skill names into discovery code.

Run both builds and dry-runs:

```text
PARAX_HOST=claude bun run build
PARAX_HOST=codex bun run build
PARAX_HOST=claude bun scripts/gen-skill-docs.ts --dry-run
PARAX_HOST=codex bun scripts/gen-skill-docs.ts --dry-run
```

Generated products must contain no Chinese static prose, unresolved placeholders, provider model IDs, persona/army wording, stale host paths, or commands unavailable in the packaged runtime.

## 11. Phase 8: final verification

### 11.1 Free verification

Run in this order, fixing deterministic failures before rerunning:

1. targeted TODO tests;
2. targeted browser tests;
3. targeted Design artifact tests;
4. generated-prose command tests;
5. dynamic build/host/package/setup tests;
6. mutation/completeness guards;
7. `bun run typecheck`;
8. `bun run lint`;
9. `bun run test`;
10. `bun run check`;
11. `npm pack --dry-run --json` and installed-package smoke in temporary HOME;
12. independent repository-clean check against the recorded baseline.

Parallel execution is allowed only for read-only or file/process-isolated tests. Do not run shared build generation, package lock updates, setup, or tests that mutate the same fixture/output concurrently.

### 11.2 Paid verification

Run selected paid scenarios one exact case at a time with visible START/END and stored evidence:

1. TODO workflow cases;
2. Design consultation;
3. Design shotgun and real imagegen;
4. Design HTML and Pretext browser behavior;
5. Design review fix/retest;
6. Autoplan UI regression;
7. Ship TODO and design-lite behavior;
8. real Codex generated-host smoke;
9. relevant periodic LLM judges.

Real Claude tests inherit the current CC Switch route. Real Codex uses the installed official Codex provider and a temporary `CODEX_HOME` containing only a symlink to the real auth file; compare real auth mtime before and after. If real Claude credentials are required, use only a symlink inside temporary `CLAUDE_CONFIG_DIR` and never read credential bytes.

### 11.3 Completion evidence

Before claiming DONE:

- every task in this plan has a passing observable test;
- all artifact producer/consumer matrix rows are closed;
- current 22 Skills plus the four new Skills have explicit behavior coverage or explicit no-TODO/no-Design classification;
- generated Claude/Codex products and packaged assets are fresh;
- actual test counts and failures are reported from output, not estimates;
- no unrelated file changed;
- no commit or push occurs unless separately requested.

## 12. Plan verification gate

The plan is executable only after two reviews use the same complete evidence bundle:

1. a blind review checks missing files, business paths, artifacts, tests, and upstream mechanisms without seeing the draft conclusions;
2. a contextual review checks this draft plus the audits and the blind findings;
3. both must return usable results;
4. every finding is reproduced against source before changing this plan;
5. the final review must explicitly confirm:
   - no 【未读·推理】 step;
   - no producer-only artifact;
   - no fake prose-only write;
   - no missing standalone/pipeline/NO_PLAN branch;
   - no role/persona mechanism substituted for a required dimension;
   - no missing dynamic-build, host, setup, package, or test consumer;
   - no known gstack defect copied without correction.

## 13. Plan review result

The blind Codex pass completed with real read-only command evidence and left `~/.codex/auth.json` mtime/size unchanged. The contextual main pass reproduced all five claims against source before editing this plan.

1. **Durable dependencies, confirmed and fixed.** `setup.ts:397-401` and `:427-443` copy declared assets, not package dependency resolution state. The plan now copies Playwright/core through both host runtime declarations, derives Claude copying from the same declaration, ships Pretext as an offline asset, and tests execution after deleting the fixture source cache.
2. **Legacy TODO reorganization, confirmed and fixed.** The plan now requires prepare approval, a separate staged canonical file, exact diff display, second replacement approval, canonical validation, atomic `replace`, and byte-preserving failure/decline tests.
3. **Browser scope, narrowing recommendation rejected with evidence.** The user-set contract requires the local single-machine core shared by Design and future QA, not only the smallest HTML screenshot path. The plan now maps every retained command category to a current Design consumer and acceptance test; any command without that proof is removed. Remote/product extensions remain excluded.
4. **Finalized standalone/NO_PLAN routes, confirmed and fixed.** Plan-bound, standalone HTML, standalone implement, and standalone review now have explicit exact-selection/no-artifact branches and free/paid tests; no route chooses the newest file.
5. **Design-review TODO authorization, confirmed and fixed.** The Design contract now names the shared TODO policy as authoritative; exact-marker fixed annotation, per-item Add/Skip, and Ship-only completion are tested in standalone and Plan-bound modes.

A separate nested Claude CLI attempt was unusable because the current server-routed `gpt-5.6-sol` label is rejected by nested Claude Code's local model validator. It was stopped rather than changing or hardcoding a model. The usable two voices are the blind Codex result and this contextual main-source reproduction.

**Review verdict: CLEAN.** No unresolved finding or 【未读·推理】 executable step remains. Production implementation may begin with Phase 0 red tests.
