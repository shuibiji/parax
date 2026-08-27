<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/parax-hero-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="assets/readme/parax-hero-light.svg">
  <img alt="ParaX — plan with evidence, build to contract, ship what passed" src="assets/readme/parax-hero-light.svg" width="100%">
</picture>

<p align="center">
  <strong>Evidence-backed software delivery from the first requirement to the final release.</strong>
</p>

<p align="center">
  <a href="#why-parax">Why ParaX</a> ·
  <a href="#skills">Skills</a> ·
  <a href="#installation">Installation</a> ·
  <a href="#upgrade">Upgrade</a> ·
  <a href="#uninstall">Uninstall</a> ·
  <a href="README.zh-CN.md">简体中文</a>
</p>

ParaX turns work done with AI into a delivery process you can inspect, resume, and verify. It creates durable handoffs for requirements, decisions, implementation, testing, QA, and release state, so the next phase reads evidence instead of trusting chat memory.

## Why ParaX

<table>
<tr>
<td width="50%" valign="top">
<strong>Requirements survive the conversation</strong><br><br>
A selected Plan records the approved scope, decisions, risks, and verification method. Later work reads that Plan rather than reconstructing intent from chat history.
</td>
<td width="50%" valign="top">
<strong>Reviews close decisions</strong><br><br>
Direction, engineering, and design reviews write approved changes and unresolved findings back into the same planning record.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<strong>Execution decides the result</strong><br><br>
Tests, commands, HTTP requests, and Browser actions determine status. A model saying “looks good” is never treated as proof.
</td>
<td width="50%" valign="top">
<strong>Release is a gate, not a gesture</strong><br><br>
Ship checks artifacts, tests, repository state, commits, and the remote result before it reports delivery complete.
</td>
</tr>
</table>

> **A claim is not a handoff.** ParaX carries work forward through explicit Markdown, JSON, JSONL, and real command results.

The operating rules are simple:

- evidence before confidence;
- artifacts carry work between phases;
- real execution determines PASS or FAIL;
- the user keeps decisions about scope, risk, and irreversible actions;
- every change stays inside the selected work and verified ownership boundary.

Read [PARAX.md](PARAX.md) for the complete operating philosophy.

## From request to release

```text
/parax:plan → /parax:autoplan → /parax:plan-case → /parax:implement → /parax:review → /parax:qa → /parax:ship
```

This is a common path, not mandatory ceremony. `/parax:plan` can start from a rough request. Focused Plan reviews and `/parax:plan-case` require an existing Plan. Implement, Review, QA, and Ship can also work from a direct request or an existing branch when their own gates are satisfied.

| Stage | Durable result |
|---|---|
| Plan | Approved scope, decisions, risks, and validation |
| Plan reviews | Findings and approved changes in the living Plan |
| CASE | Executable Given/When/Then behavior contract |
| Implement | Code and tests built against the current contract |
| Review | Diff findings, fixes, decisions, and clearance state |
| QA | Executed evidence and a machine-authoritative result |
| Ship | Verified release files, commit, push, and PR/MR state |

## Skills

Not sure where to start?

| What you need | Start with |
|---|---|
| Shape a rough requirement | `/parax:plan` |
| Review an existing Plan end to end | `/parax:autoplan` |
| Build an approved Plan or direct request | `/parax:implement` |
| Review the current branch | `/parax:review` |
| Execute the real behavior | `/parax:qa` or `/parax:qa-only` |
| Prepare a verified repository release | `/parax:ship` |

<details>
<summary><strong>Browse all 28 Skills</strong></summary>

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

</details>

### Host support

| Host | Installed set | Boundary |
|---|---:|---|
| Claude Code | 28 Skills | Full Skill set through `parax@skills-dir` |
| Codex | 24 Skills | Through `parax@parax-local`; excludes `codex`, `careful`, `freeze`, and `unfreeze` |

The omitted Codex Skills depend on calling Codex from another host or on Claude Code confirmation and file-edit hooks that Codex cannot currently enforce in the same way. When Codex cannot obtain an external Claude review, ParaX completes the full single-host review and marks cross-model review unavailable. It never substitutes a second local Codex process and calls it another model.

## Installation

### Requirements

`Git` · `Bun 1.0+` · `Node.js with npm/npx` · `Claude Code and/or Codex`

> Installing the package is inert. ParaX has no `postinstall`; host files are written only after an explicit `parax setup`, and Setup installs only the hosts you select.

### Global npm

```bash
npm install --global parax-skills
parax setup
```

Pin a specific release when reproducibility matters:

```bash
npm install --global parax-skills@1.0.0
```

<details>
<summary><strong>Use one-shot npx instead</strong></summary>

```bash
npx --yes parax-skills@latest setup
```

Setup copies the Runtime and Skills into durable host locations, so clearing the npx cache does not break an existing installation.

</details>

<details>
<summary><strong>Install from a Git checkout</strong></summary>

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

</details>

<details>
<summary><strong>Select hosts without the interactive setup</strong></summary>

```bash
parax setup --host claude --default --quiet
parax setup --host codex --default --quiet
parax setup --host both --default --quiet
parax setup --host auto --default --quiet
```

`claude` and `codex` install one host. `both` installs both integrations. `auto` installs only supported host CLIs already found on `PATH`.

</details>

Claude Code receives the local `parax@skills-dir` plugin. Codex receives `parax@parax-local` from a ParaX-managed local marketplace. Setup performs both registrations; there is no separate plugin-install step. The visible commands are `/parax:plan`, `/parax:review`, and the other namespaced commands above, not bare `/plan` or legacy `/parax-plan` Skills.

### Routing scope

On the first interactive Skill run without routing rules, ParaX asks where automatic routing should live:

| Scope | Claude Code | Codex | Use it when |
|---|---|---|---|
| Project | `<repo>/CLAUDE.md` | `<repo>/AGENTS.md` | The rules should travel with this repository; recommended |
| Global | `~/.claude/CLAUDE.md` | `$CODEX_HOME/AGENTS.md` | You want the rules in every project on that host |

Project instructions are more specific than global instructions. The choice is tracked separately for each host and project.

```bash
parax routing status --host claude
parax routing install --host claude --scope project
parax routing install --host claude --scope global
```

Use `--host codex` for Codex. Declining project scope suppresses the prompt only in that project; a global decline suppresses it everywhere on that host:

```bash
parax routing decline --host claude --scope project
parax routing reset --host claude --scope project
parax routing decline --host claude --scope global
```

## Upgrade

```bash
parax upgrade
```

Inside a supported host, use `/parax:parax-upgrade`.

Upgrade preserves the recorded installation mode: global npm stays global, npx refreshes the durable Runtime from a fresh package, and Git stays on its recorded checkout with a clean fast-forward requirement. Installed Runtimes are backed up before Repair. A failed Repair restores the previous Runtime and exits without claiming success. Codex upgrades also preserve the plugin's enabled or disabled state.

## Uninstall

```bash
parax uninstall
```

| Option | Effect |
|---|---|
| `--keep-state` | Keep configuration and project records |
| `--force` | Skip interactive confirmation for automation |

Uninstall removes only locations and registrations that ParaX can prove it owns. Foreign same-name Skills, marketplaces, and plugins are left alone.

Remove the global package afterwards when applicable:

```bash
npm uninstall --global parax-skills
```

An npx installation has no persistent package to remove. A Git checkout remains until you delete that directory yourself.

## Diagnose and repair

```bash
parax doctor
parax setup --repair
parax config
```

- **A Skill is missing:** run Doctor, then Repair after ownership is confirmed.
- **Codex needs authentication:** run `codex login`; Setup never reads or copies credential contents.
- **Browser checks cannot start:** provide Chrome/Chromium or let Setup install Playwright Chromium. Use `PARAX_BROWSER_EXECUTABLE_PATH` for an explicit executable.
- **Git upgrade is refused:** commit or stash changes in the recorded ParaX checkout and verify that the branch has an upstream.
- **A same-name foreign installation exists:** move or remove that registration yourself. ParaX will not overwrite it.

## Platform support

| Platform | Status |
|---|---|
| Linux | Supported and tested |
| macOS | Best-effort; the lifecycle has not been fully exercised there |
| WSL2 | Not yet tested |
| Native Windows | Experimental; prefer WSL2 for now |

## Project

[Operating philosophy](PARAX.md) · [Release history](CHANGELOG.md)

ParaX builds on ideas from [gstack](https://github.com/garrytan/gstack) and [Superpowers](https://github.com/obra/superpowers). It is not affiliated with or endorsed by either project.
