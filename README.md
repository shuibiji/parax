# parax

PRD-driven, gated, traceable agent skills for Claude Code and Codex.

## Install and set up

Package installation is intentionally inert: `npm install` does not change Claude, Codex, or `~/.parax`. Host configuration happens only when you run `setup` explicitly.

For a persistent `parax` command:

```bash
npm install --global parax-skills
parax setup
```

For a one-shot setup without a global package install:

```bash
npx --yes parax-skills setup
```

Interactive setup asks where to install:

- Claude Code
- Codex
- Claude Code and Codex

It installs every parax skill supported by each selected host. It does not offer per-skill selection.

Setup then offers question tuning once, so you know the feature exists. It stays off unless you choose to enable it, and the offer is skipped in quiet or non-terminal installs and after you have answered it or set the key yourself. For non-interactive use, select the host explicitly:

```bash
parax setup --host claude --quiet
parax setup --host codex --quiet
parax setup --host both --quiet
```

If you use the one-shot form, replace `parax` in later commands with `npx --yes parax-skills`.

## Configuration

```bash
parax config                       # interactive editor; requires a TTY
parax config list                  # effective values and their sources
parax config defaults              # display defaults; does not reset anything
parax config get <key>
parax config set <key> <value>
```

Initial defaults keep update checks on, automatic upgrades off, question tuning off, and Codex reviews enabled when Codex is available. Advanced settings remain adjustable through `parax config`.

## Diagnose and repair

```bash
parax doctor
parax setup --repair
```

`doctor` is read-only. It checks owned runtime roots, installed versions, host registrations, canonical skill copies, Codex metadata, and Claude hooks. It reports foreign, partial, stale, missing, and broken installation state. Use `setup --repair` only when doctor identifies an owned, repairable installation; repair never adds a host that was not already installed.

## Uninstall

```bash
parax uninstall
parax uninstall --keep-state
```

Uninstall removes only parax-owned runtimes, skill registrations, and hooks. `--keep-state` preserves parax configuration and project state.

## Installation boundary

parax uses its npm-managed runtime for both hosts. Claude's plugin and marketplace installation paths are not supported: there is no `.claude-plugin` manifest, no `${CLAUDE_PLUGIN_ROOT}` dependency, and no `claude plugin install` step.
