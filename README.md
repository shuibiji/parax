# ParaX

**English** | [简体中文](README.zh-CN.md)

ParaX turns software work done with AI into a delivery process you can inspect, resume, and verify. It helps turn a request into a Plan, review that Plan before coding, implement against agreed behavior, check the real result, and release only after the gates pass.

Requirements, decisions, test results, and release status are left in files instead of being trapped in chat history.

## Core ideas

- **Evidence before confidence.** A test result needs a command and an exit status. A review needs findings and decisions, not a confident summary.
- **Artifacts carry the work forward.** Planning, implementation, review, QA, and Ship read the durable output of the previous phase.
- **Real execution decides status.** Tests, Browser actions, HTTP requests, and command results determine PASS or FAIL. Model prose does not.
- **The user keeps the decisions.** ParaX asks when scope, risk, or an irreversible action belongs to the user.
- **Stay inside the job.** Work is bounded by the selected Plan, the current diff, and explicit ownership checks.

Read [PARAX.md](PARAX.md) for the complete operating philosophy.

## Workflow

A common delivery loop is:

```text
/parax:plan → /parax:autoplan → /parax:plan-case → /parax:implement → /parax:review → /parax:qa → /parax:ship
```

Use only the stages the work needs. `/parax:plan` can start from a rough request. The focused Plan reviews and `/parax:plan-case` require an existing Plan. Implement, Review, QA, and Ship can also work from a direct request or an existing branch when their own gates are satisfied.

## Skills

All commands use the `parax:` namespace.

<!-- skills:en:start -->
### Planning and specification

| Skill | What it does |
|---|---|
| `/parax:plan` | Turns a rough requirement into an evidence-backed Plan |
| `/parax:autoplan` | Runs the applicable Plan reviews in order and reaches the approval gate |
| `/parax:plan-review` | Challenges direction, premises, scope, alternatives, and completeness |
| `/parax:plan-eng-review` | Defines the implementation contract, reuse, failures, tests, and complexity |
| `/parax:plan-design-review` | Reviews planned UI and UX decisions before implementation |
| `/parax:plan-case` | Adds the current BDD/CASE behavior contract to a selected Plan |

### Build, verify, and release

| Skill | What it does |
|---|---|
| `/parax:implement` | Builds from a Plan or direct request under TDD and checklist gates |
| `/parax:review` | Reviews the real branch diff, tests, completeness, and risks |
| `/parax:qa` | Executes observable behavior and repairs only reproduced failures |
| `/parax:qa-only` | Executes the same behavior and reports results without repairs |
| `/parax:ship` | Runs release gates, updates release files, commits, pushes, and opens a PR/MR |

### Design

| Skill | What it does |
|---|---|
| `/parax:design-consultation` | Establishes or updates the project design system |
| `/parax:design-shotgun` | Compares materially different visual directions and records the choice |
| `/parax:design-html` | Turns an approved direction or reference into validated UI output |
| `/parax:design-review` | Audits a running page with responsive Browser evidence |

### Engineering methods and project memory

| Skill | What it does |
|---|---|
| `/parax:bdd` | Applies Given/When/Then scenario-writing rules |
| `/parax:tdd` | Applies RED → GREEN → REFACTOR discipline |
| `/parax:checklists` | Uses shared engineering standards during implementation and review |
| `/parax:codegraph` | Queries code structure and impact, with a non-blocking fallback |
| `/parax:codex` | Requests a Codex review, challenge, or consultation |
| `/parax:context-save` | Saves a compact project checkpoint |
| `/parax:context-restore` | Restores a checkpoint, decisions, and next steps |
| `/parax:learn` | Searches, summarizes, exports, or prunes project learnings |
| `/parax:plan-tune` | Manages saved question preferences and statistics |

### Safety and lifecycle

| Skill | What it does |
|---|---|
| `/parax:careful` | Requires confirmation before destructive Bash operations |
| `/parax:freeze` | Restricts Write and Edit operations to one directory |
| `/parax:unfreeze` | Removes the active directory write boundary |
| `/parax:parax-upgrade` | Upgrades ParaX while preserving its installation mode |
<!-- skills:en:end -->

### Host support

| Host | Installed set | Notes |
|---|---:|---|
| Claude Code | 28 Skills | Full Skill set through `parax@skills-dir` |
| Codex | 24 Skills | Through `parax@parax-local`; excludes `codex`, `careful`, `freeze`, and `unfreeze` |

The omitted Codex Skills depend on calling Codex from another host or on Claude Code confirmation and file-edit hooks that Codex cannot currently enforce in the same way. When a workflow running in Codex cannot obtain an external Claude review, it completes the full single-host review and reports cross-model review as unavailable. It never substitutes a second local Codex process and calls it another model.

## Installation

### Requirements

- Git
- Bun 1.0 or newer
- Node.js with npm/npx
- Claude Code, Codex, or both

Installing the package is inert: ParaX has no `postinstall`. Host files are written only after an explicit `parax setup`, and Setup installs only the hosts you select.

### Global npm

```bash
npm install --global parax-skills
parax setup
```

To pin the release instead of following npm's latest tag:

```bash
npm install --global parax-skills@1.0.0
```

### One-shot npx

```bash
npx --yes parax-skills@latest setup
```

Setup copies the Runtime and Skills into durable host locations, so clearing the npx cache does not break an existing installation.

### Git checkout

macOS and Linux:

```bash
git clone <repository-url> parax
cd parax
./setup
```

Windows PowerShell:

```powershell
git clone <repository-url> parax
cd parax
.\setup.ps1
```

Git installations upgrade from the recorded checkout and accept only a clean, verified fast-forward. ParaX does not reset or clean local work.

### Select hosts without the interactive setup

```bash
parax setup --host claude --default --quiet
parax setup --host codex --default --quiet
parax setup --host both --default --quiet
parax setup --host auto --default --quiet
```

`claude` and `codex` install one host. `both` installs both integrations. `auto` installs only supported host CLIs already found on `PATH`.

Claude Code receives the local `parax@skills-dir` plugin. Codex receives `parax@parax-local` from a ParaX-managed local marketplace. Setup performs both registrations; there is no separate plugin-install step. The visible commands are `/parax:plan`, `/parax:review`, and the other namespaced commands above, not bare `/plan` or legacy `/parax-plan` Skills.

## Upgrade

Upgrade from the CLI:

```bash
parax upgrade
```

Or run this inside a supported host:

```text
/parax:parax-upgrade
```

Upgrade preserves the recorded installation mode:

- a global npm installation stays global npm;
- an npx installation refreshes the durable Runtime from a fresh package;
- a Git installation stays on its recorded checkout and requires a clean fast-forward.

Installed host Runtimes are backed up before Repair. If Repair fails, ParaX restores the previous Runtime and exits without claiming success. Codex upgrades also preserve the plugin's enabled or disabled state.

## Uninstall

Remove ParaX host integrations and owned Runtime files:

```bash
parax uninstall
```

Useful options:

```bash
parax uninstall --keep-state
parax uninstall --force
```

`--keep-state` keeps configuration and project records. `--force` skips the interactive confirmation for automation. Uninstall removes only locations and registrations that ParaX can prove it owns; foreign same-name Skills, marketplaces, and plugins are left alone.

Then remove the package or checkout, if applicable:

```bash
npm uninstall --global parax-skills
```

An npx installation has no persistent npm package to remove. A Git checkout remains until you delete that directory yourself.

## Maintenance and troubleshooting

```bash
parax doctor
parax setup --repair
parax config
```

- **A Skill is missing:** run `parax doctor`, then `parax setup --repair` after ownership is confirmed.
- **Codex needs authentication:** run `codex login`; Setup never reads or copies credential contents.
- **Browser checks cannot start:** provide a working Chrome/Chromium or let Setup install Playwright Chromium. Use `PARAX_BROWSER_EXECUTABLE_PATH` for an explicit executable.
- **Git upgrade is refused:** commit or stash changes in the recorded ParaX checkout and verify that the branch has an upstream.
- **A same-name foreign installation exists:** move or remove the foreign registration yourself. ParaX will not overwrite it.

## Platform support

| Platform | Status |
|---|---|
| Linux | Supported and tested |
| macOS | Best-effort; the lifecycle has not been fully exercised there |
| WSL2 | Not yet tested |
| Native Windows | Experimental; prefer WSL2 for now |

## Project links

- [Operating philosophy](PARAX.md)
- [Release history](CHANGELOG.md)

ParaX builds on ideas from [gstack](https://github.com/garrytan/gstack) and [Superpowers](https://github.com/obra/superpowers). It is not affiliated with or endorsed by either project.
