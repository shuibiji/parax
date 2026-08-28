# Changelog

All notable changes to ParaX are documented in this file.

## [1.0.0] - Unreleased

### Added

- Initial ParaX package prepared for its first public npm release, with explicit, inert package installation and host setup for Claude Code and Codex.
- Durable Runtime and Skill installation for global npm, one-shot npx, and local Git source checkouts.
- Planning, implementation, review, QA, Browser, Design, learning, checklist, and Ship workflows with generated host-specific products.
- Read-only Doctor diagnostics, owned-only Uninstall with verified daemon shutdown, and installation-mode-preserving Upgrade.
- Browser automation with project state isolation, persistent profiles, execution evidence, and Playwright Chromium verification.
- Machine-readable plan, review, QA, design, TODO, learning, and release evidence used by downstream workflow gates.
- Host-native automatic Skill routing metadata for Claude Code and Codex, including Codex companion metadata with real Skill invocation names.
- Optional Context Mode setup for selected hosts, with existing-install preservation and native repository-tool degradation when unavailable.
- CodeGraph degradation based on required repository evidence rather than one host's fixed tool names.
- Meaning-first language rules for natural target-language prose while preserving fixed machine structures in English.

### Safety

- Setup installs only explicitly selected hosts and refuses to overwrite foreign runtimes, Skills, or hooks.
- Uninstall preserves foreign processes and shared Playwright caches and never removes the npm package or Git checkout automatically.
- Upgrade verifies npm or Git identity, requires fast-forward-only Git updates, and restores durable Runtime backups after repair failure.
