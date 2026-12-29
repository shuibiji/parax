<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/parax-hero-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="assets/readme/parax-hero-light.svg">
  <img alt="ParaX: plan with evidence, build to contract, verify repository delivery" src="assets/readme/parax-hero-light.svg" width="100%">
</picture>

<p align="center">
  <strong>Evidence for every step from the first request to a verified pull or merge request.</strong>
</p>

<p align="center">
  <a href="#why-parax">Why ParaX</a> ·
  <a href="#skills">Skills</a> ·
  <a href="#installation">Installation</a> ·
  <a href="#upgrade">Upgrade</a> ·
  <a href="#uninstall">Uninstall</a> ·
  <a href="README.zh-CN.md">简体中文</a>
</p>

ParaX turns work done with AI into a delivery process you can inspect, resume, and verify. It records requirements, decisions, implementation, testing, QA, and repository delivery status in a local database and supporting files that the next phase can read instead of relying on chat memory.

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
<strong>Verify repository delivery</strong><br><br>
Ship checks artifacts, tests and repository state, then verifies the commit, push and PR/MR. It does not deploy the application or publish a ParaX release.
</td>
</tr>
</table>

> **“Done” is not evidence.** ParaX stores project records in one local database (`~/.parax/parax.db` by default). Screenshots, logs, and command results provide the supporting evidence.

The operating rules are simple:

- evidence before confidence;
- artifacts carry work between phases;
- real execution determines PASS or FAIL;
- the user keeps decisions about scope, risk, and irreversible actions;
- project edits stay within the authorized task and files. Setup changes only installation locations it verifies ParaX manages.

Read [PARAX.md](PARAX.md) for the complete operating philosophy.

## From request to repository delivery

```text
/parax:plan → /parax:autoplan → /parax:implement → /parax:review → /parax:qa → /parax:ship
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
| Ship | Verified commit, push and PR/MR status |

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
| Verify and submit repository changes | `/parax:ship` |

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
| `/parax:plan-case-review` | Stores full BDD scenarios in a separate CASE (`parax_cases`) and writes confirmed requirements, tasks, review results and the CASE link back to the formal Plan |
| `/parax:case-review` | Reviews existing CASE scenarios against their formal Plan |

### Build, verify, and release

| Skill | What it does |
|---|---|
| `/parax:implement` | Builds from a Plan or direct request with TDD and the required checklists |
| `/parax:review` | Reviews the real branch diff, tests, completeness, and risks |
| `/parax:browse` | Checks a page, captures a screenshot, or reads browser diagnostics |
| `/parax:qa` | Executes observable behavior and repairs only reproduced failures |
| `/parax:qa-only` | Executes the same behavior and reports results without repairs |
| `/parax:ship` | Checks delivery requirements, updates release files, then commits, pushes and verifies the PR/MR without deploying or publishing ParaX |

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
| `/parax:bdd` | Explains Given/When/Then rules when opened directly and points to `/parax:plan-case-review` to write scenarios |
| `/parax:tdd` | Explains RED → GREEN → REFACTOR when opened directly and points to `/parax:implement` for coding |
| `/parax:checklists` | Uses shared engineering standards during implementation and review |
| `/parax:codex` | Requests a review, challenge, or consultation from the host's external reviewer |
| `/parax:context-save` | Saves a compact project checkpoint |
| `/parax:context-restore` | Restores a checkpoint, decisions, and next steps |
| `/parax:learn` | Searches, summarizes, exports, or prunes project learnings |

### Safety and lifecycle

| Skill | What it does |
|---|---|
| `/parax:careful` | Checks `Bash` on Claude Code and Codex and `run_command` on AGY. MEDIUM requires confirmation; HIGH is blocked |
| `/parax:freeze` | Limits edits to one directory: Claude Code `Write`/`Edit`, Codex `apply_patch`, AGY `write_file`/`edit_file` |
| `/parax:unfreeze` | Removes the active directory write limit |
| `/parax:config` | Manages preferences, review routes, concurrency, and project settings |
| `/parax:upgrade` | Upgrades ParaX while preserving its installation mode |
<!-- skills:en:end -->

</details>

### Host support

| Host | Installed set | How Skills are exposed |
|---|---:|---|
| Claude Code | 29 Skills | `/parax:<name>`, e.g. `/parax:plan`, via `parax@skills-dir` in `~/.claude/skills/parax/` |
| Codex | 29 Skills | `$parax-<name>`, e.g. `$parax-plan`, via links in `$CODEX_HOME/skills/parax-*` by default. An absolute `PARAX_SKILLS_ROOT` takes precedence; relative paths are rejected |
| Antigravity | 29 Skills | `/parax-<name>`, e.g. `/parax-plan`, via `~/.gemini/config/plugins/parax/skills/parax-*` |

Use `/parax:config` in Claude Code, `$parax-config` in Codex, or `/parax-config` in Antigravity (AGY). All three hosts accept the same input:

- No arguments: see all 18 numbered settings with values, sources and options under Global, Routes and Project. Items 12 through 17 require a Git working tree. No popup opens.
- Send a number or key, such as `3`, `update_check` or `review claude`, for one question about that setting. If the host cannot show all choices, they appear in text.
- Send `3 false`, `max_concurrency 8`, a clear request in your own words, or a complete command to apply it directly. `/parax:config list` shows the seven global keys. `$parax-config branch configure {"base_branch":"trunk"}` sets the project's base branch.

In a terminal, `parax config` shows local tools, review routes, global settings and, inside a working tree, the current project. Choose Global, Routes, Project or Refresh. Pick concurrency 1/2/4/8 or Custom. Choose a local base branch and additional protected names or globs. Confirm the Changes summary once to save everything, or press Esc to discard the batch.

Choose a review model from the target tool’s catalog and an effort level from that model’s list, or select `Follow tool`. Without a selected model or a list of supported levels, effort follows the tool. Run `parax config refresh codex` to refresh just Codex. A successful refresh clears retired choices; a failed refresh keeps the previous catalog.

For an explicit second opinion, `/parax:codex` and `/parax-codex` ask Codex by default. In Codex, `$parax-codex` asks Claude. If the reviewer is unavailable, the Skill reports the reason and stops. It never tries a third provider.

## Installation

### Requirements

`Git` · `Bun 1.3.8+` · at least one host CLI (Claude Code, Codex, or Antigravity) for automatic host detection

The release installers set up Bun automatically if it is missing or too old. On native Windows, install Node.js first: Setup uses `node` to check Playwright Chromium.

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
git clone https://github.com/shuibiji/parax.git parax && cd parax && bun install --frozen-lockfile && bun setup.ts
```

In the checkout, use `bun bin/parax.ts` in place of `parax` in the commands below. For example, use `bun setup.ts --host claude` to select Claude Code or `bun bin/parax.ts upgrade` to update from Git.

Setup runs without a menu. The default, `--host auto`, configures ParaX only for locally installed hosts. If none of the three CLIs (`claude`, `codex`, `agy`) is found, installation exits with an error instead of defaulting to Claude Code.

Choose `--host claude`, `--host codex`, or `--host agy` for one host, `--host both` for Claude Code and Codex, or `--host all` for all three. Explicit selections install the integrations even if a CLI is missing. For example:

```bash
parax setup --host both
parax setup --host agy
parax setup --host all
```

Add `--quiet` to suppress progress messages. A normal install also checks Playwright Chromium and installs it if needed only when `PARAX_BROWSER_EXECUTABLE_PATH` is unset. If the selected executable fails to launch, Setup reports the original error. Install host CLIs separately; Setup checks for them without downloading them.

After all selected integrations install successfully, Setup creates the local database (`~/.parax/parax.db` by default) and tries each tool’s model catalog once. Missing credentials, offline tools and invalid caches do not block installation or trigger sign-in. Saving a review route fills any untried catalogs. Repair and Doctor skip discovery. `--quiet` keeps status and diagnostics visible.

The seven global keys have built-in defaults. Setup creates the SQLite database without writing global preference overrides. After installation, view or change these settings with `parax config` in a terminal, `/parax:config` in Claude Code, `$parax-config` in Codex, or `/parax-config` in Antigravity.

| Setting | Default |
|---|---|
| Decline Skill routing (`routing_declined`) | Off |
| Branch creation | Ask for the complete name each time |
| Automatic update checks | On |
| Automatic external reviews (`external_reviews`) | Enabled |
| API recovery (`api_recovery_enabled`) | On |
| Skip manual engineering review recommendations (`skip_eng_review`) | Off |
| Automatically open the task monitor (`monitor_enabled`) | Off |

Run `parax monitor [--batch <id>]` in an interactive terminal to watch the current project or one batch. The monitor is read-only and works even when item 18 (`monitor_enabled`) is off. Use `parax status --json` in scripts. `parax --help` lists all 14 public commands.

Run `parax config set monitor_enabled true` to open a monitor automatically in tmux when starting or resuming a batch. Each managed main step can open a read-only viewer for its job's stdout and stderr. External reviews open no viewer. Closing a viewer leaves the job running. Completion or cancellation closes the batch's automatic panes; failures and blocked jobs leave them open for inspection. On native Windows, outside tmux, or in a zoomed or small pane, jobs continue in the background.

Set `skip_eng_review` to `true` to omit manual engineering review recommendations. The Ship Dashboard then shows `SKIPPED (global)` for engineering and can clear the work when its other requirements are met. The five-column planning Dashboard keeps the actual status or `not run` and lists `Skip Eng Review` separately. Skipping creates no clean review record. You can still request an engineering review, and Autoplan runs as usual.

### Terminal language

ParaX terminal messages and menus are always in English. This applies only to the terminal interface; Skill text, conversations, exports, and user input keep their original language.

### Branch creation

The default `ask` mode does not invent a name. When Implement or Ship needs to leave a protected branch, ParaX asks for the complete branch name and validates it before creating anything.

For branch name suggestions, choose `smart` in `parax config` or run `parax config set branch_naming_default smart`. Smart mode reads the project's local branches and the current branches reported by `origin`. It follows a clear repeated convention when one exists; otherwise it falls back to `feat`, `fix`, `refactor`, `docs`, `test`, or `chore` plus a short slug. To set a project-specific pattern, pass a `branch_naming` object to `parax branch configure` via stdin, for example: `printf '%s' '{"branch_naming":{"mode":"smart","pattern":"{type}/{slug}"}}' | parax branch configure`.

`main`, `master`, `develop`, `developer`, `uat`, and `test` are protected by exact name. The detected base branch and project-configured protection entries are added to that set. For example, protecting `test` does not also protect `test/login`. Before reporting a candidate as available, ParaX queries the real remote. A failed remote query is reported as unknown and blocks automatic branch creation or shipping.

### Skill discovery and native Hooks

Claude Code loads `parax@skills-dir` from `${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills/parax/`. The plugin links to the installed runtime under `~/.parax/runtimes/claude`.

Codex discovers `$parax-*` through top-level links in `$CODEX_HOME/skills/parax-*` (normally `~/.codex/skills/parax-*`). An absolute `PARAX_SKILLS_ROOT` overrides `$CODEX_HOME/skills`; a relative value raises an error. The links point to `~/.parax/runtimes/codex/codex-skills/parax-*` by default. No marketplace or plugin registration is needed.

Setup merges nine ParaX commands across eight events in `$CODEX_HOME/hooks.json`, preserving unrelated Hooks. They handle `$parax-careful`, `$parax-freeze`, `$parax-unfreeze`, incomplete answers, and recovery diagnostics. Re-running Setup updates the same entries. Review and trust new or changed definitions in `/hooks`; Doctor checks registration separately from trust.

Antigravity loads the plugin from `~/.gemini/config/plugins/parax/`. An absolute `GEMINI_HOME` replaces `~/.gemini`. The runtime lives in `~/.parax/runtimes/agy`. The plugin's `hooks.json` defines four native Hook groups: Careful and Freeze (`PreToolUse`), question fallback (`PostToolUse`), and recovery (`Stop` and `SessionStart`). Setup preserves a disabled plugin's setting.

### Skill routing

Antigravity uses the plugin's `rules/AGENTS.md`. Setup leaves `~/.gemini/GEMINI.md` untouched. Disabling or removing the plugin removes its routing from the session configuration.

In Claude Code and Codex, `spawned` sessions skip the routing offer. In interactive sessions, the Skill preamble checks the global instruction file first, then the project file:

| Host | Global file | Project file |
|---|---|---|
| Claude Code | `${CLAUDE_CONFIG_DIR:-$HOME/.claude}/CLAUDE.md` | `<repo>/CLAUDE.md` |
| Codex | `${CODEX_HOME:-$HOME/.codex}/AGENTS.md` | `<repo>/AGENTS.md` |

If either file contains `## Skill routing`, ParaX skips the offer. Only when `HAS_ROUTING` is `no` and `ROUTING_DECLINED` is explicitly `false` does the Skill offer to append rules to the global file or keep manual invocation. If reading the preference fails, the value stays blank and the offer is skipped. Setup does not write either file.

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

### API recovery in manual sessions

Claude API recovery is enabled by default on new installations. Codex and Antigravity share the `api_recovery_enabled` setting. Setup preserves your choice. These rules apply only to manual sessions. Managed workflows use the orchestrator’s retry policy.

```bash
parax config set api_recovery_enabled true
parax config set api_recovery_enabled false
```

Claude Code performs its own API retries first. If an active ParaX turn still ends with `StopFailure` because of `rate_limit`, `overloaded`, or `server_error`, ParaX can start a short-lived worker that resumes the same session with the same working directory and permission mode. It never raises permissions or resumes remote web sessions. A chain of consecutive failures gets no more than three automatic recovery attempts. Permanent errors and unsafe or unknown permission modes are recorded but not resumed.

`Waiting for API response` alone does not start recovery. If Claude hangs without emitting `StopFailure`, this version cannot detect the interruption; resume the session manually. Recovery writes its result to the same Claude transcript, so reopen or resume the session if the original terminal does not refresh. Use `parax recovery status` to inspect local state or `parax recovery cancel <session-id>` to cancel a pending recovery.

Codex records transient failures for diagnosis without launching an automatic resume. Use `parax recovery --host codex status` to inspect records or `parax recovery --host codex cancel <session-id>` to cancel tracking for a session.

Antigravity can continue an active ParaX main session in place once after a transient `Stop` error. It leaves child sessions, pending questions, and turns already continuing alone.

## Upgrade

```bash
parax upgrade
```

Use `/parax:upgrade` in Claude Code, `$parax-upgrade` in Codex, or `/parax-upgrade` in Antigravity.

For a release install, `parax upgrade` moves forward to the latest release. Use `parax upgrade --version <X.Y.Z>` to switch to a specific release, including an older one. A Git install requires a clean checkout and accepts only fast-forward updates from its upstream branch.

Before repairing the selected hosts, ParaX backs up their installed Runtimes. If Repair fails, it restores the previous Runtime and exits with an error. Codex upgrades regenerate the installed `$parax-*` Skills and their top-level links, then remove only legacy registrations that ParaX can prove it owns. Antigravity upgrades refresh the runtime and plugin together.

## Uninstall

```bash
parax uninstall
```

| Option | Effect |
|---|---|
| `--keep-state` | Keep configuration and project records |
| `--force` | Skip interactive confirmation for automation |

Uninstall removes only locations, Skill links, and Hook entries that ParaX can prove it owns. Foreign Hooks, same-name Skills, marketplaces, and plugins are left alone. ParaX checks each runtime separately and removes `~/.parax/runtimes/` only when empty. It preserves other files and retained upgrade backups there and skips the directory if it is a symlink or junction.

Use `parax uninstall --host agy` to remove only the managed Antigravity plugin and runtime, keeping the other hosts and shared state. A full uninstall removes the managed install root (default `~/.parax/install`) and launcher, even with `--keep-state`. In a shared directory it removes only managed releases and `current-version`. It leaves the shared Bun installation and any Git checkout in place.

## Diagnose and repair

```bash
parax doctor
parax setup --repair
parax config
```

- **A Skill is missing:** run Doctor, then Repair after ownership is confirmed.
- **Codex needs authentication:** run `codex login`; Setup never reads or copies credential contents.
- **Browser checks fail to start:** on native Windows, check that `node` is on `PATH`. If you set `PARAX_BROWSER_EXECUTABLE_PATH`, check that executable first. A launch failure returns the original error. With no explicit path, `parax setup` installs Playwright Chromium if needed. Repair skips the download.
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
