# ParaX

[简体中文](README.zh-CN.md)

**Software delivery workflows for Claude Code and Codex that leave evidence behind.**

ParaX turns an AI coding conversation into a traceable delivery loop. Requirements become a durable Plan. Reviews write decisions back into that Plan. Behavior scenarios become an implementation contract. QA executes real boundaries and records a machine-readable result. Ship verifies the release state before it pushes anything.

**A claim is not a handoff.** ParaX hands work from one phase to the next through explicit Markdown, JSON, and JSONL artifacts, plus commands whose exit status can be checked.

> **npm status, 2026-08-26:** `parax-skills` is not yet published. The public registry currently returns `E404`, so npm and npx examples below become usable only after the first release. The prepared first release is `1.0.0`; source installation is available to people who already have repository access.

## Why ParaX exists

AI coding tools are fast, but a long chat can hide important questions:

- Which requirement was actually approved?
- Was the architecture reviewed, or merely discussed?
- Did a test process pass, or did the model say it looked good?
- Was the implemented behavior exercised at its real boundary?
- Can the next session recover the decisions without replaying the conversation?
- Did release work preserve the repository, credentials, caches, and unrelated files?

ParaX makes those questions part of the workflow instead of leaving them to memory.

| Without a durable workflow | With ParaX |
|---|---|
| Requirements remain in chat history | A selected Plan is the primary requirement |
| Reviews end as prose in the current session | Review decisions and evidence are recorded |
| Test intent and test execution blur together | Process exits and captured evidence determine status |
| UI QA is inferred from source | Browser work runs against a real page when the scope needs it |
| Backend work starts a browser for formality | Commands, tests, or HTTP boundaries are used directly |
| “Done” is whatever the last response claimed | Ship checks artifacts, tests, Git state, and remote results |

ParaX is not an autonomous replacement for engineering judgment. It makes the state of the work inspectable, keeps decisions with their evidence, and stops when a decision belongs to the user.

## Core philosophy

The complete operating principles are in [PARAX.md](PARAX.md). ParaX keeps that document readable as one whole while generated Skill preambles carry only the short rules needed during execution.

### Command names by host

Claude Code loads ParaX as the local `parax@skills-dir` plugin. Its commands use the plugin namespace, such as `/parax:plan`, `/parax:review`, and `/parax:implement`; ParaX does not install bare `/plan` commands or flat `/parax-plan` Claude Skills. Codex keeps the existing `parax-*` Skill names, so the same commands are `/parax-plan`, `/parax-review`, and `/parax-implement` there. Command examples below use the Claude Code form.

## The delivery loop

```text
Intent
  │
  ▼
/parax:plan ───────────────► selected Plan
  │
  ▼
/parax:autoplan ───────────► reviewed Plan + final approval gate
  │
  ▼
/parax:plan-case ──────────► executable behavior contract
  │
  ▼
/parax:implement ──────────► code + tests
  │
  ▼
/parax:review ─────────────► diff review + audit evidence
  │
  ├── /parax:qa ───────────► executed evidence + bounded repair
  │
  └── /parax:qa-only ──────► executed evidence, no repair
  │
  ▼
/parax:ship ───────────────► verified commit, push, and PR/MR state
```

The loop is composable, not mandatory ceremony. Planning sub-reviews require an existing Plan. Implementation, code review, QA, and Ship also have standalone modes for direct requests or an existing branch diff.

### What each handoff contains

| Phase | Reads | Produces | What can stop it |
|---|---|---|---|
| Plan | Request, repository evidence, external evidence when appropriate | Selected Plan with explicit scope, decisions, risks, and validation | Missing facts or unresolved user decisions |
| Plan review | Selected Plan and relevant code facts | Review records and approved changes in the same living Plan | Rejected premise, unresolved finding, or missing Plan |
| CASE | Plan and planning-review substance | One current terminal `## PARAX CASE REPORT` | Scenarios that cannot be traced to the requirement |
| Implement | Plan or direct request, technical review, optional CASE | Code and tests under TDD and shared checklists | Missing required decision or failed verification |
| Review | Branch diff, Plan when present, tests, prior evidence | Audit records, fixes or explicit decisions, clearance state | Unresolved blocking finding or failing gate |
| QA | Observable behavior at Browser, HTTP, command, or test boundary | Final report and machine-authoritative `run.json` | Unexecuted scope, failed process, stale evidence, or unreproduced claim |
| Ship | Diff, tests, review state, current QA evidence when present | VERSION/CHANGELOG changes, commits, push, PR/MR and Ship record | Dirty or unsafe state, failed gate, remote mismatch, or missing approval |

## See one bounded delivery

A typical feature loop looks like this inside Claude Code or Codex:

```text
You: /parax:plan Add expiring team invitations.
     → ParaX reads the repository, resolves requirement decisions, and writes a Plan.

You: /parax:autoplan
     → Direction, applicable UI/UX, and engineering constraints are reviewed serially.
     → You receive the final approval decision after the applicable reviews finish.

You: /parax:plan-case
     → Given/When/Then examples are added to the selected Plan as the behavior contract.

You: /parax:implement
     → The implementation follows the Plan, technical review, CASE, TDD, and checklists.

You: /parax:review
     → The actual diff, tests, scope, completeness, and risks are checked.

You: /parax:qa
     → The behavior is executed at its real boundary. Only reproduced failures may be repaired.

You: /parax:ship
     → Release gates run before commits, push, and PR/MR state are reported.
```

At every step, the next phase reads the artifact produced by the previous phase. Repeating a confident summary is never a substitute for that artifact.

## Choose the right Skill

### Planning choices

| Need | Use | Do not confuse it with |
|---|---|---|
| Turn an unclear request into a Plan | `/parax:plan` | `/parax:autoplan`, which reviews an existing Plan |
| Run all applicable Plan reviews in order | `/parax:autoplan` | One focused sub-review |
| Challenge direction, premises, scope, and alternatives | `/parax:plan-review` | Engineering implementation detail |
| Lock implementation contract, reuse, dependencies, failures, tests, and complexity | `/parax:plan-eng-review` | Product-direction review |
| Review planned UI and UX decisions before code | `/parax:plan-design-review` | `/parax:design-review`, which audits a running page |
| Turn an approved Plan into behavior examples | `/parax:plan-case` | General BDD guidance in `/parax:bdd` |

### Review, QA, Ship, and Upgrade

| Need | Use | Mutation boundary |
|---|---|---|
| Inspect a branch diff, test state, completeness, and code risk | `/parax:review` | May apply reviewed fixes or ask for decisions according to its gates |
| Execute behavior and repair only a reproduced failure | `/parax:qa` | Business source/tests may change only after execution reproduces the failure |
| Execute the same observable behavior without fixing it | `/parax:qa-only` | Does not change business source, tests, TODOs, Git state, or commits |
| Prepare and publish repository release work | `/parax:ship` | May update VERSION/CHANGELOG, commit, push, and create a PR/MR after gates |
| Upgrade the ParaX installation itself | `/parax:parax-upgrade` | Preserves global npm, npx, or Git installation mode; does not ship your app |

`/parax:ship` is a repository release workflow. It does not deploy an application to a production platform. `/parax:parax-upgrade` updates ParaX, not the project being built.

## Installation

### Requirements

| Requirement | Why it is needed |
|---|---|
| Git | Source installation, project identity, review, and Ship |
| Bun 1.0+ | Setup, Runtime, generators, and public CLI |
| Node.js with npm/npx | npm and npx installation and upgrade modes |
| Claude Code and/or Codex | At least one host for the installed Skills |

ParaX does not install Git, Bun, Node.js, npm, or Claude Code. Installing the npm package is inert: there is no `postinstall`, and package installation alone does not modify host configuration, `~/.parax`, or the current project. Explicit Setup installs the selected host integrations. Default installation also ensures Browser automation; Codex second voice and Codegraph remain opt-in add-ons unless the Codex host makes the Codex CLI required. Setup never initializes the current project.

### Global npm

After publication, omitting a version and writing `@latest` both resolve npm's current `latest` dist-tag. An immutable version installs exactly that release:

```bash
npm install --global parax-skills
npm install --global parax-skills@latest
npm install --global parax-skills@1.0.0
parax setup
```

This mode keeps a persistent `parax` command.

### One-shot npx

```bash
npx --yes parax-skills@latest setup
npx --yes parax-skills@1.0.0 setup
```

Setup copies Runtime code, dependencies, and Skills into durable host roots. Deleting the npx cache therefore does not break already installed Skills. Run later lifecycle commands as `npx --yes parax-skills@latest <command>`, or use `/parax:parax-upgrade` inside a host session.

### Git source

There is no public repository URL yet. Do not treat a private remote as a public installation source. With authorized source access:

```bash
git clone <parax-repository-url> parax
cd parax
./setup
```

On native Windows PowerShell, run:

```powershell
.\setup.ps1
```

The root `./setup` and `setup.ps1` entry points verify and record that checkout as the installation source. Future upgrades require a clean tree and a verified fast-forward. ParaX does not reset, clean, or overwrite local Git work.

## Setup and hosts

Run interactive Setup when a terminal is available:

```bash
parax setup
```

Setup does not ask for a language or persist the detected locale. TUI language is resolved from `PARAX_LANG`, then global `tui_language`, then `LC_ALL`, `LC_MESSAGES`, `LANG`, and finally English. Change the persistent preference separately with `parax config`.

The interactive host chooser is a registry-driven multiselect. Claude Code is selected by default, but Setup installs only the hosts you leave selected. A CLI found on `PATH` is reported as status information; detection never silently selects another host.

After host selection, choose `Default installation`, `Custom installation`, or `Cancel`. For automation, choose the host and profile explicitly:

```bash
parax setup --host claude --default --quiet
parax setup --host codex --default --quiet
parax setup --host both --default --quiet
parax setup --host auto --default --quiet
parax setup --host claude --custom --with browser,codegraph --quiet
parax setup --host claude --custom --with none --quiet
```

| Host choice | Meaning |
|---|---|
| `claude` | Install only the Claude Code integration |
| `codex` | Install only the Codex integration and require the Codex CLI |
| `both` | Install both integrations and require one shared Codex CLI |
| `auto` | Install only supported host CLIs detected on `PATH` |

`both` does not run two models together and does not install two ParaX versions. It installs the current ParaX release into both host locations.

For Claude Code, Setup builds one canonical plugin at `~/.parax/runtime/claude-plugin`, exposes it through `~/.claude/skills/parax`, and stores the 28 Skills under the plugin's `skills/` directory with their original internal names. The generated `.claude-plugin/plugin.json` contains plugin identity only; the single Hook set lives at `hooks/hooks.json` inside the same plugin, so Claude enables or disables Skills and Hooks together. Setup removes legacy ParaX Hook copies from `~/.claude/settings.json`. It does not call `claude plugin install`, use the Marketplace, or require `--plugin-dir`. Codex keeps its existing `~/.codex/skills/parax-*` registrations.

Claude Code remains the only authority for whether the local plugin is enabled. Disable or re-enable it without deleting the ParaX Runtime:

```bash
claude plugin disable parax@skills-dir --scope user
claude plugin enable parax@skills-dir --scope user
```

Setup and Repair preserve that Claude-owned enabled state; ParaX does not add a second Config switch.

| Host | Installed set | Deliberate omissions |
|---|---:|---|
| Claude Code | 28 Skills | None |
| Codex | 24 Skills | `/parax:codex`, `/parax:careful`, `/parax:freeze`, `/parax:unfreeze`, which require Claude-specific controls |

**Default installation** installs every selected host and ensures Browser automation by probing a real Chromium launch, installing Playwright Chromium when needed, and probing again. It does not change Config or write implicit defaults. Claude-only installs may optionally add Codex second voice and Codegraph. When the Codex host is selected, the Codex CLI is already required, so only Codegraph remains an add-on.

**Custom installation** shows Browser automation, Codex, Codegraph, and the user-facing global Config settings except `tui_language`. Host-required Codex is locked. The user chooses only explicit overrides, sees one merged preview, confirms once, and the Config batch is validated before one lock and one atomic replacement. Leaving an already installed capability unchecked does not uninstall it.

Successful dependency downloads keep their native URLs and progress hidden behind one dynamic `[current/total]` status line. A selected operation that fails prints its bounded raw error, continues independent steps, appears as failed in the final summary, and makes Setup exit non-zero. Unselected capabilities do not fail Setup.

Browser-dependent Skills use one shared capability probe. Without a launchable browser they report Browser unavailable and leave unrelated workflows alone. `PARAX_BROWSER_EXECUTABLE_PATH` and `PARAX_BROWSER_CDP_ENDPOINT` remain supported alternatives to downloaded Chromium.

ParaX installs Codex through OpenAI's official macOS/Linux curl installer or Windows PowerShell installer, never through npm and never with `codex-plugin-cc`. The platform commands are:

```bash
curl -fsSL https://chatgpt.com/codex/install.sh | sh
```

```powershell
powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"
```

Setup does not launch login, collect an API key, or read credential bytes. A missing login is reported as `sign-in required`; run `codex login` after Setup, or provide `CODEX_API_KEY`/`OPENAI_API_KEY` through your own shell or secret manager. Automatic second-voice paths fall back to the primary model when Codex is unavailable; direct Codex calls report the missing capability.

When selected, Codegraph is installed once and its MCP integration is configured separately for every selected host. Setup never runs `init`, `sync`, or `reindex` against the current directory. Without Codegraph, callers fall back to Read/grep. Run `/codegraph init`, `/codegraph sync`, or `/codegraph reindex` to mutate the current project's index. With no path argument, each command targets the current Git project root; an explicit `[path]` overrides that target.

Setup installs the complete supported Skill set for each selected host; it does not provide a per-Skill picker.

## Recommended workflows and standalone rules

Full Plan review:

```text
/parax:plan → /parax:autoplan → /parax:plan-case → /parax:implement → /parax:review → /parax:ship
```

Manual focused reviews:

```text
/parax:plan → /parax:plan-review → /parax:plan-eng-review → /parax:plan-case → /parax:implement → /parax:review → /parax:ship
```

Insert `/parax:qa` or `/parax:qa-only` after Review and before Ship when runtime acceptance is part of the delivery.

- `/parax:plan` always runs standalone.
- `/parax:autoplan`, `/parax:plan-review`, `/parax:plan-eng-review`, `/parax:plan-design-review`, and `/parax:plan-case` require an existing Plan. They offer `/parax:plan` when one cannot be selected; they do not fabricate review evidence.
- `/parax:implement`, `/parax:review`, and `/parax:ship` run with or without a Plan. With a Plan, they consume its current review state. Without one, they operate on the direct request or branch diff and clearly omit Plan-scoped clearance.
- A planned implementation needs the current engineering-review gate. A direction review alone is not a substitute.
- `/parax:qa` and `/parax:qa-only` run standalone and select Browser, HTTP, command, or test execution from the observable boundary.
- Design Skills run independently with their documented input, or consume a selected Plan when appropriate.

## All 28 Skills

The table uses Claude Code command names. The local plugin contributes the `parax:` namespace while each nested Skill keeps its original internal name. Codex installs the same supported Skills with `parax-` directory and command names.

<!-- skills:en:start -->
### Plan and specification

| Skill | Use it for |
|---|---|
| `/parax:plan` | Turn an unclear requirement into an evidence-backed Plan |
| `/parax:autoplan` | Run the applicable Plan reviews serially and reach final approval |
| `/parax:plan-review` | Challenge direction, premises, scope, alternatives, consistency, and completeness |
| `/parax:plan-eng-review` | Define implementation contract, reuse, dependencies, failure modes, tests, and complexity |
| `/parax:plan-design-review` | Review UI/UX decisions in a Plan and write approved constraints back |
| `/parax:plan-case` | Add one current BDD/CASE behavior contract to the selected Plan |

### Build, verify, and release

| Skill | Use it for |
|---|---|
| `/parax:implement` | Build from a Plan or direct request under TDD and checklist gates |
| `/parax:review` | Review the real branch diff, tests, completeness, and risks |
| `/parax:qa` | Execute observable behavior and repair only reproduced failures |
| `/parax:qa-only` | Execute observable behavior and finalize evidence without repair |
| `/parax:ship` | Run release gates, maintain release files, commit, push, and create a PR/MR |

### Design

| Skill | Use it for |
|---|---|
| `/parax:design-consultation` | Establish or update the project design system |
| `/parax:design-shotgun` | Compare materially different visual directions and record approval |
| `/parax:design-html` | Turn an approved direction or reference into validated HTML/framework output |
| `/parax:design-review` | Audit a running page with responsive Browser evidence and optional proven fixes |

### Engineering methods and evidence

| Skill | Use it for |
|---|---|
| `/parax:bdd` | Apply Given/When/Then scenario-writing rules |
| `/parax:tdd` | Apply RED → GREEN → REFACTOR discipline |
| `/parax:checklists` | Use the same domain standards during implementation and review |
| `/parax:codegraph` | Query code structure and impact through codegraph, with a non-blocking fallback |
| `/parax:codex` | Request a Codex review, adversarial challenge, or consultation |

### Context and preferences

| Skill | Use it for |
|---|---|
| `/parax:context-save` | Save a compact project checkpoint |
| `/parax:context-restore` | Restore a checkpoint, decisions, and next steps |
| `/parax:learn` | Search, summarize, export, or prune project learnings |
| `/parax:plan-tune` | Manage saved AskUserQuestion preferences and statistics |

### Safety and lifecycle

| Skill | Use it for |
|---|---|
| `/parax:careful` | Require confirmation before destructive Bash operations |
| `/parax:freeze` | Restrict Write/Edit operations to one directory |
| `/parax:unfreeze` | Remove the active directory write boundary |
| `/parax:parax-upgrade` | Upgrade ParaX while preserving its recorded installation mode |
<!-- skills:en:end -->

## Artifacts, state, and authority

Global state defaults to `~/.parax/`. Project-scoped state lives under `~/.parax/projects/<slug>/`, where the slug is derived from project identity rather than the current working-directory spelling.

| Artifact | Purpose | Authority rule |
|---|---|---|
| Selected Plan | Primary requirement for planned work | Consumers must select it explicitly; “latest-looking file” is not enough |
| `## PARAX REVIEW REPORT` | Current review summary inside the Plan | Rebuilt from recorded review evidence |
| `## PARAX CASE REPORT` | Terminal behavior contract inside the Plan | Re-running replaces that one report rather than appending stale copies |
| Review ledger | Append-only audit history | A summary cannot erase the underlying records |
| QA run directory | Inputs, execution records, report, and checkout identity | Finalized state is immutable for that run |
| `run.json` | Machine authority for QA status | Process results, not model prose, determine PASS/FAIL/UNVERIFIED |
| Design artifacts | Direction, approval, HTML, screenshots, and audit evidence | Final consumers require finalized artifacts |
| TODO and Ship records | Deferred work and release history | Completion is identity- and release-bound |

Copying an old Plan or QA file does not satisfy a gate. Consumers validate structure, currentness, source, status, and, where applicable, repository identity.

## Lifecycle commands

### Configuration

```bash
parax config                       # interactive editor; requires a TTY
parax config list                  # effective values and their source
parax config defaults              # display defaults; does not reset
parax config get <key>
parax config set <key> <value>
parax config reset <key>           # delete the explicit value
parax config is-set <key>
```

All nine keys can be changed independently with `parax config set`. The interactive editor shows the eight user-facing settings; internal `routing_declined` remains CLI-only. The editor first lets you select every setting to change, asks one mutually exclusive value for each, shows a combined preview, then confirms once. It validates the whole batch before taking one config lock and replacing `~/.parax/config.json` atomically once.

`parax config reset <key>` removes that key from the stored JSON. The effective value then comes from the implicit default; Reset does not write the default literal. For `workspace_root`, the interactive choices support a custom path, literal `null` to disable sibling-workspace scanning, Reset, and Keep.

| Key | Default | Meaning |
|---|---|---|
| `explain_level` | `default` | Detailed `default` or shorter `terse` answers |
| `tui_language` | `auto` | Global lifecycle TUI language: `auto`, `en`, or `zh-CN` |
| `routing_declined` | `false` | Internal record that Skill routing was declined |
| `update_check` | `true` | Automatic release checks |
| `auto_upgrade` | `false` | Automatic eligible upgrade after detection; identity gates still run |
| `codex_reviews` | `enabled` | Enable or disable automatic Codex second opinions |
| `question_tuning` | `false` | Apply saved per-question preferences |
| `cross_project_learnings` | `false` | Search user-stated learnings from other projects |
| `workspace_root` | `~/conductor/workspaces` | Sibling workspace root; set literal `null` to disable scanning |

TUI language resolves in this order: `PARAX_LANG` → global `tui_language` → `LC_ALL` → `LC_MESSAGES` → `LANG` → English fallback. `auto` follows the system locale. A legacy `ui_language` value remains readable and moves to `tui_language` on the next Config write. Localization covers interactive Setup, Config, Upgrade, and Uninstall. CLI names and flags, config keys, JSON/JSONL fields, Markdown artifact headings, enum/status tokens, paths, package names, raw dependency errors, generated Skill prose, and generated artifacts remain unchanged.

### Doctor and Repair

```bash
parax doctor
parax setup --repair
```

Doctor is read-only. It reports owned Runtime state, version, host registration, canonical Skill copies, Codex metadata, Claude hooks, and foreign/partial/stale/missing/broken conditions.

Repair targets only existing, provably ParaX-owned host installations. It does not add a host merely because a CLI appears on `PATH`, install or remove Browser/Codex/Codegraph, or change Config. It repairs the owned Runtime and host registration while preserving the existing capability and configuration state.

### Upgrade

```bash
parax upgrade
```

Upgrade reads the installation receipt written by Setup:

- global npm stays global npm and installs the verified `latest` release;
- npx uses a fresh package to refresh durable Runtime roots without retaining the cache path;
- Git stays on the recorded checkout, requires a clean tree, and accepts only a verified fast-forward.

With interactive stdin and stdout, Upgrade presents the localized current installation, one progress line per verification/install phase, and a final summary. Non-TTY callers retain the exact machine output contracts `PARAX_UPGRADE_OK` and `PARAX_ALREADY_CURRENT`; TTY presentation never contaminates those tokens.

Before host Repair, all installed Runtime roots are backed up. A failure restores the previous Runtime, exits non-zero, and does not claim success.

### Uninstall

```bash
parax uninstall
parax uninstall --force
parax uninstall --keep-state
```

With a TTY, Uninstall shows a localized preview, asks once for confirmation, and prints a final summary. `--force` skips all prompts for automation; non-TTY operation keeps a plain text confirmation fallback unless forced.

Uninstall first identifies Browser and Design daemon state. It sends a stop request or signal only when PID, command marker, and state agree. Foreign processes are preserved. It then removes only provably ParaX-owned Runtime roots, Skill registrations, and hooks. `--keep-state` preserves configuration and project state. The shared Playwright browser cache is always preserved.

Uninstall does not remove the global npm package or Git checkout:

```bash
npm uninstall --global parax-skills   # global npm mode; run parax uninstall first
rm -rf <your-parax-checkout>          # Git mode; verify the path yourself
```

npx mode leaves no persistent npm package to remove.

## Safety model

ParaX treats the operator's real environment as outside the test fixture unless a path is explicitly selected for installation or execution.

- No `postinstall`: downloading the package performs no host setup.
- Explicit host selection: Setup installs only `claude`, `codex`, `both`, or detected `auto` targets.
- Ownership checks: Setup, Repair, and Uninstall refuse to replace foreign same-name Runtime or Skill locations.
- Process identity: daemon shutdown verifies saved PID and command markers before HTTP or signals.
- Git restraint: source upgrades require a clean checkout and use fetch plus fast-forward only.
- Runtime rollback: a failed upgrade Repair restores the previous installed Runtime.
- Boundary-driven QA: backend work does not start Browser unless Browser is the observable boundary.
- Evidence-driven status: tests and command exits, not AI prose, decide verification state.

## Platform and verification status

| Platform | Status | Meaning |
|---|---|---|
| Linux | **supported and tested** | Lifecycle, Browser, and real Codex scenarios were exercised on Linux |
| macOS | **best-effort** | Code paths exist, but the release candidate has not been CI-tested on macOS |
| WSL2 | **not yet tested** | Expected to follow Linux behavior; this is not a verified support claim |
| Native Windows | **experimental** | `setup.ps1`, PowerShell Codex installation, junction linking, and Node-based Chromium probing exist, but the full release candidate has not run on Windows and generated workflows still contain Bash assumptions |

Use WSL2 rather than native Windows today.

Release-candidate evidence recorded on Linux for `1.0.0`:

- TypeScript typecheck, ESLint, generated-Skill freshness, and whitespace checks passed.
- Free gate: **3354 passed, 2 skipped, 0 failed** across 281 files.
- Real Browser suite: **11 passed, 0 failed**.
- Three real Codex scenarios passed: adapter invocation, Claude-to-Codex Skill mediation, and generated Codex product consumption.
- npm pack/install/CLI smoke and `npm publish --dry-run --ignore-scripts` passed in isolated roots.
- Repository branch, HEAD, refs, Git configuration, and real credential metadata were checked before and after the isolated lifecycle runs.

This evidence does not make untested platforms tested, and it does not make the npm package published. After the real publication, `bun run verify:published` must install the immutable `parax-skills@1.0.0` registry release and run its CLI.

## Troubleshooting

**npm or npx returns `E404`**

The package is not published as of 2026-08-26. Do not rewrite registry settings or copy credentials to work around that state. Wait for the first release or use a Git source you are authorized to access.

**A Skill is missing from `/skills`**

Run `parax doctor`. After ownership is confirmed, run `parax setup --repair`. In Claude Code, search for `/parax:plan`; in Codex, search for `/parax-plan`. ParaX does not install a bare `/plan` command.

**Setup cannot detect a host**

An explicit `--host claude` selection installs the integration even when the Claude CLI is absent, reports the missing CLI, and exits non-zero after the final summary. Selecting `--host codex` installs the integration and attempts the official Codex CLI installer; if authentication is still missing, run `codex login`.

**Chromium does not launch**

Provide a working system Chrome/Chromium, or let Setup install Playwright Chromium into its configured cache. Set `PARAX_BROWSER_EXECUTABLE_PATH` when an explicit executable is required, then rerun Setup.

**Git upgrade refuses to run**

Commit or stash changes in the recorded ParaX source checkout and ensure its branch has an upstream. ParaX does not reset or clean it.

**A similarly named foreign Skill already exists**

ParaX refuses to overwrite it. Move or rename the foreign location, then rerun Setup. A matching `parax-` prefix alone is not treated as proof of ownership.

## Provenance

ParaX builds on lessons from [gstack](https://github.com/garrytan/gstack) and [Superpowers](https://github.com/obra/superpowers). It is not affiliated with, endorsed by, or an official distribution of either project, and it is not a renamed gstack build.

- **Inspired by gstack:** organizing workflows by delivery phase, evidence before action, artifact handoffs, Browser-backed QA, lifecycle repair, and testing prose mechanisms with real commands, synthetic records, mutation guards, and end-to-end runs.
- **Directly ported at the mechanism level:** the template/Resolver-to-host-Skill skeleton, staged Plan Review/QA/Ship handoffs, Browser/Design command and daemon-state model, canonical Runtime plus Skill linking and Repair, update checks and snooze behavior, and corresponding classes of tests. Implementations were rewritten for ParaX paths, artifacts, hosts, and safety boundaries.
- **Adapted for ParaX:** technical review dimensions instead of people or role simulation; backend QA without ceremonial Browser startup; finalized `run.json` as machine authority; project-isolated state; npm, npx, and Git lifecycle modes.
- **ParaX-owned workflows:** Implement, TDD, BDD, Plan CASE, shared checklists, codegraph integration, deterministic REVIEW/CASE structure, and finalized QA/Design consumer contracts.
- **Learned from Superpowers:** TDD, verify-before-completion discipline, Skill self-testing, and testing the Skill itself.

See [CHANGELOG.md](CHANGELOG.md) for release history.
