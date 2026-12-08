# Changelog

All notable changes to ParaX are documented in this file.

## [1.0.0] - Unreleased

### Added

- Prepared a single cross-platform archive for the first ParaX release on GitHub Releases.
- Install the Runtime and Skills for Claude Code and Codex using curl, PowerShell, or a local Git checkout.
- Planning, implementation, review, QA, Browser, Design, learning, checklist, and Ship workflows with generated host-specific products.
- Read-only Doctor diagnostics, owned-only Uninstall with verified daemon shutdown, and installation-mode-preserving Upgrade.
- Browser automation with project state isolation, persistent profiles, execution evidence, and Playwright Chromium verification.
- Machine-readable plan, review, QA, design, TODO, learning, and release evidence used by downstream workflow gates.
- Host-native automatic Skill routing metadata for Claude Code and Codex, including Codex companion metadata with real Skill invocation names.
- Optional Context Mode setup for selected hosts, with existing-install preservation and native repository-tool degradation when unavailable.
- Meaning-first language rules for natural target-language prose while preserving fixed machine structures in English.

### Safety

- Setup installs detected hosts by default or the hosts you select and refuses to overwrite foreign runtimes, Skills, or hooks.
- Uninstall removes the ParaX installation and its managed launchers, leaving Bun, Git checkouts, foreign processes, and shared Playwright caches in place.
- Upgrade verifies the recorded release or Git source, requires fast-forward-only Git updates, and restores durable Runtime backups after repair failure.
