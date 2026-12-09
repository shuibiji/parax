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

ParaX turns work done with AI into a delivery process you can inspect, resume, and verify. It records requirements, decisions, implementation, testing, QA, and release state in files and command results that the next phase can read instead of relying on chat memory.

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
<strong>Release is verified end to end</strong><br><br>
Ship checks artifacts, tests, repository state, commits, and the remote result. It reports delivery complete only after those checks pass.
</td>
</tr>
</table>

> **“Done” is not evidence.** ParaX carries work between phases through explicit Markdown, JSON, JSONL, and real command results.

The operating rules are simple:

- evidence before confidence;
- artifacts carry work between phases;
- real execution determines PASS or FAIL;
- the user keeps decisions about scope, risk, and irreversible actions;
- every change stays within the selected task and only in locations ParaX has verified it owns.

Read [PARAX.md](PARAX.md) for the complete operating philosophy.

## From request to release

```text
/parax:plan → /parax:autoplan → /parax:plan-case-review → /parax:implement → /parax:review → /parax:qa → /parax:ship
```

This is a common path, not a required sequence. `/parax:plan` can start from a rough request. Focused Plan reviews and `/parax:plan-case-review` require an existing Plan. Implement, Review, QA, and Ship can also work from a direct request or an existing branch once their own prerequisites and safety checks are satisfied.

| Stage | Output for the next stage |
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
| Inspect a page, screenshot, or browser log | `/parax:browse` |
| Execute the real behavior | `/parax:qa` or `/parax:qa-only` |
| Prepare a verified repository release | `/parax:ship` |

<details>
<summary><strong>Browse all 29 Skills</strong></summary>

<!-- skills:en:start -->
### Planning and specification

| Skill | What it does |
|---|---|
| `/parax:plan` | Turns a rough requirement into an evidence-backed Plan |
| `/parax:autoplan` | Runs the applicable Plan reviews in order, then asks for approval |
| `/parax:plan-review` | Challenges direction, premises, scope, alternatives, and completeness |
| `/parax:plan-eng-review` | Defines the implementation contract, reuse, failures, tests, and complexity |
| `/parax:plan-design-review` | Reviews planned UI and UX decisions before implementation |
| `/parax:plan-case-review` | Adds the current BDD/CASE behavior contract to a selected Plan |
| `/parax:case-review` | Reviews existing CASE scenarios against their formal Plan |

### Build, verify, and release

| Skill | What it does |
|---|---|
| `/parax:implement` | Builds from a Plan or direct request with TDD and the required checklists |
| `/parax:review` | Reviews the real branch diff, tests, completeness, and risks |
| `/parax:browse` | Checks a page, captures a screenshot, or reads browser diagnostics |
| `/parax:qa` | Executes observable behavior and repairs only reproduced failures |
| `/parax:qa-only` | Executes the same behavior and reports results without repairs |
| `/parax:ship` | Verifies release requirements, updates release files, commits, pushes, and opens a PR/MR |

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
| `/parax:codex` | Requests a Codex review, challenge, or consultation |
| `/parax:context-save` | Saves a compact project checkpoint |
| `/parax:context-restore` | Restores a checkpoint, decisions, and next steps |
| `/parax:learn` | Searches, summarizes, exports, or prunes project learnings |

### Safety and lifecycle

| Skill | What it does |
|---|---|
| `/parax:careful` | Requires confirmation before destructive Bash operations |
| `/parax:freeze` | Restricts Write and Edit operations to one directory |
| `/parax:unfreeze` | Removes the active directory write limit |
| `/parax:config` | Views or changes global settings and the current project's branch policy |
| `/parax:upgrade` | Upgrades ParaX while preserving its installation mode |
<!-- skills:en:end -->

</details>

### Host support

| Host | Installed set | How Skills are exposed |
|---|---:|---|
| Claude Code | 29 Skills | Full Skill set through `parax@skills-dir`; invoke as `/parax:plan`, `/parax:review`, and the other `/parax:*` names |
| Codex | 28 Skills | Top-level `$parax-*` links under `$CODEX_HOME/skills`; excludes only `codex`, which would call Codex from inside Codex |

In Claude Code, use `/parax:config`; in Codex, use `$parax-config`. With no arguments, the Skill shows the five public global settings and their sources, plus the branch policy if you're in a Git repository. It waits for your choice before changing anything. In a terminal, use `parax config` for global settings.

To skip the menu, pass arguments in the session: `/parax:config list` shows all six global settings, and `$parax-config branch configure {"base_branch":"trunk"}` sets the base branch for the current project. Both hosts accept the same arguments.

Codex includes `$parax-careful`, `$parax-freeze`, and `$parax-unfreeze`. Setup installs their user-level lifecycle Hooks in `$CODEX_HOME/hooks.json`. The only omitted Skill is `$parax-codex`, because its job is to request Codex from another host. When Codex cannot obtain an external Claude review, ParaX completes the full single-host review and marks cross-model review unavailable. It never substitutes a second local Codex process and calls it another model.

## Installation

### Requirements

`Git` · `Bun 1.3.8+` · at least one host CLI (Claude Code or Codex) for automatic host detection

The release installers set up Bun automatically if it is missing or too old.

### macOS / Linux / WSL2

```bash
curl -fsSL https://github.com/shuibiji/parax/releases/latest/download/install.sh | sh
```

To select a host and version:

```bash
curl -fsSL https://github.com/shuibiji/parax/releases/latest/download/install.sh | sh -s -- --host claude --version 1.0.0
```

### Windows PowerShell

```powershell
irm https://github.com/shuibiji/parax/releases/latest/download/install.ps1 | iex
```

To pass arguments, download the script and then run it:

```powershell
$f = Join-Path $env:TEMP "parax-install.ps1"
irm https://github.com/shuibiji/parax/releases/latest/download/install.ps1 -OutFile $f
& $f -TargetHost claude -Version 1.0.0
```

### Install from Git for development

```bash
git clone https://github.com/shuibiji/parax.git parax && cd parax && bun setup.ts
```

In the checkout, use `bun bin/parax.ts` in place of `parax` in the commands below. For example, use `bun setup.ts --host claude` to select Claude Code or `bun bin/parax.ts upgrade` to update from Git.

Setup runs without a menu. The default, `--host auto`, configures ParaX only for locally installed hosts. If neither host is found, installation exits with an error instead of defaulting to Claude Code. Use `--host claude`, `--host codex`, or `--host both` to install the selected integrations even if a host CLI is missing. For example:

```bash
parax setup --host both
```

Add `--quiet` to suppress progress messages. A normal install also checks Playwright Chromium and installs it if needed. Setup does not download the Codex CLI; install it separately if you want Codex to review work from another host.

The five public settings have built-in defaults. Setup does not write a ParaX preferences file. After installation, view or change these settings with `parax config` in a terminal, `/parax:config` in Claude Code, or `$parax-config` in Codex.

| Setting | Default |
|---|---|
| Branch creation | Ask for the complete name each time |
| Automatic update checks | On |
| Codex second-opinion reviews | Enabled |
| Claude API recovery | On |
| Skip manual engineering review recommendations (`skip_eng_review`) | Off |

Set `skip_eng_review` to `true` to omit manual engineering review recommendations. The Dashboard then shows `SKIPPED (global)` for engineering and can clear the work when its other requirements are met. This creates no clean review record. You can still request an engineering review, and Autoplan runs as usual.

### Terminal language

ParaX terminal messages and menus are always in English. This applies only to the terminal interface; Skill text, conversations, exports, and user input keep their original language.

### Branch creation

The default `ask` mode does not invent a name. When Implement or Ship needs to leave a protected branch, ParaX asks for the complete branch name and validates it before creating anything.

For branch name suggestions, choose `smart` in `parax config` or run `parax config set branch_naming_default smart`. Smart mode reads the project's local branches and the current branches reported by `origin`. It follows a clear repeated convention when one exists; otherwise it falls back to `feat`, `fix`, `refactor`, `docs`, `test`, or `chore` plus a short slug. A project can still define an explicit `branch_naming.pattern` in `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/config.json`.

`main`, `master`, `develop`, `developer`, `uat`, and `test` are protected by exact name. The detected base branch and project-configured protection entries are added to that set. For example, protecting `test` does not also protect `test/login`. Before reporting a candidate as available, ParaX queries the real remote. A failed remote query is reported as unknown and blocks automatic branch creation or shipping.

Claude Code receives the local `parax@skills-dir` plugin and keeps the `/parax:*` invocation syntax used throughout this README. Codex keeps its installed Runtime at `~/.codex/parax` and stores generated Skills under `~/.codex/parax/codex-skills/parax-*`. Each Skill is exposed through a top-level link in `$CODEX_HOME/skills/parax-*` (normally `~/.codex/skills/parax-*`) and invoked as `$parax-plan`, `$parax-review`, `$parax-ship`, or another `$parax-*` name. Setup creates only the selected host integrations; Codex does not use a ParaX marketplace or plugin registration.

For Codex, Setup merges the Careful and Freeze safety entries into `$CODEX_HOME/hooks.json` without replacing unrelated Hooks. Re-running Setup updates one ParaX-owned set instead of appending duplicates; Uninstall removes only that set. Codex requires review and trust for new or changed non-managed Hooks, so open `/hooks` after Setup and trust the ParaX definitions before relying on the safety Skills.

### Skill routing

When a generated Skill starts, its preamble checks the selected host's global instruction file first, then the project instruction file:

| Host | Global file | Project file |
|---|---|---|
| Claude Code | `${CLAUDE_CONFIG_DIR:-$HOME/.claude}/CLAUDE.md` | `<repo>/CLAUDE.md` |
| Codex | `${CODEX_HOME:-$HOME/.codex}/AGENTS.md` | `<repo>/AGENTS.md` |

If either file already contains `## Skill routing`, ParaX does not offer to add the rules again. If neither file contains routing and routing has not been declined, the Skill offers to append the routing rules to the global file or keep manual Skill invocation. Setup does not write either instruction file.

To add page checks to an existing `## Skill routing` section, copy the line for your host.

Claude Code:

```text
- Inspect a page, take a screenshot, or check browser logs → invoke /parax:browse
```

Codex:

```text
- Inspect a page, take a screenshot, or check browser logs → invoke $parax-browse
```

Declining the offer records one user-level preference. Re-enable the offer at any time with:

```bash
parax config set routing_declined false
```

### Claude API recovery

Claude API recovery is available only in Claude Code and is enabled by default for new installations. Rerunning Setup preserves your choice. Use `parax config` to change it at any time without changing any `/parax:*` commands:

```bash
parax config set claude_api_recovery true
parax config set claude_api_recovery false
```

Claude Code performs its own API retries first. If an active ParaX turn still ends with `StopFailure` because of `rate_limit`, `overloaded`, or `server_error`, ParaX can start a short-lived worker that resumes the same session with the same working directory and permission mode. It never raises permissions or resumes remote web sessions. A chain of consecutive failures gets no more than three automatic recovery attempts. Permanent errors and unsafe or unknown permission modes are recorded but not resumed.

`Waiting for API response` alone does not start recovery. If Claude hangs without emitting `StopFailure`, this version cannot detect the interruption; resume the session manually. Recovery writes its result to the same Claude transcript, so reopen or resume the session if the original terminal does not refresh. Use `parax recovery status` to inspect local state or `parax recovery cancel <session-id>` to cancel a pending recovery.

## Upgrade

```bash
parax upgrade
```

Inside Claude Code, use `/parax:upgrade`. Inside Codex, use `$parax-upgrade`.

For a release install, `parax upgrade` moves forward to the latest release. Use `parax upgrade --version <X.Y.Z>` to switch to a specific release, including an older one. A Git install requires a clean checkout and accepts only fast-forward updates from its upstream branch.

Before repairing the selected hosts, ParaX backs up their installed Runtimes. If Repair fails, it restores the previous Runtime and exits with an error. Codex upgrades regenerate the installed `$parax-*` Skills and their top-level links, then remove only legacy registrations that ParaX can prove it owns.

## Uninstall

```bash
parax uninstall
```

| Option | Effect |
|---|---|
| `--keep-state` | Keep configuration and project records |
| `--force` | Skip interactive confirmation for automation |

Uninstall removes only locations, Skill links, and Hook entries that ParaX can prove it owns. Foreign Hooks, same-name Skills, marketplaces, and plugins are left alone.

Uninstall removes `~/.parax/install` and the ParaX-managed launcher, even with `--keep-state`. It leaves the shared Bun installation and any Git checkout in place.

## Diagnose and repair

```bash
parax doctor
parax setup --repair
parax config
```

- **A Skill is missing:** run Doctor, then Repair after ownership is confirmed.
- **Codex needs authentication:** run `codex login`; Setup never reads or copies credential contents.
- **Browser checks cannot start:** run `parax setup` to install Playwright Chromium if needed. Repair skips this download. To use an existing Chrome or Chromium executable, set `PARAX_BROWSER_EXECUTABLE_PATH`.
- **Git upgrade is refused:** commit or stash changes in the recorded ParaX checkout and verify that the branch has an upstream.
- **A same-name foreign installation exists:** move or remove that registration yourself. ParaX will not overwrite it.

## Platform support

| Platform | Release installer |
|---|---|
| Windows | PowerShell (`install.ps1`) |
| Linux | `curl` + `sh` (`install.sh`) |
| macOS | `curl` + `sh` (`install.sh`) |
| WSL2 | `curl` + `sh` (`install.sh`) |

## Project

[Operating philosophy](PARAX.md) · [Release history](CHANGELOG.md)

ParaX builds on ideas from [gstack](https://github.com/garrytan/gstack) and [Superpowers](https://github.com/obra/superpowers). It is not affiliated with or endorsed by either project.
