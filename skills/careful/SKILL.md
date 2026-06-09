---
name: careful
description: |
  Safety guard. Before every Bash command, inspect for destructive patterns
  (rm -rf, DROP TABLE, force push, git reset --hard, kubectl/docker delete) and
  ask the user to confirm (soft, may proceed). Always active once installed.
  Use when asked to "be careful", "safety mode", "prod mode", 小心一点.
allowed-tools:
  - Bash
triggers:
  - be careful
  - safety mode / prod mode
  - 小心一点 / 安全模式
preamble-tier: 1
hooks:
  PreToolUse:
    - matcher: "Bash"
      hooks:
        - type: command
          command: "bun ${CLAUDE_PLUGIN_ROOT}/skills/careful/scripts/check-careful.ts"
metadata:
  sf-type: auxiliary
  sf-module: careful
  version: "1.0.0"
---

<!-- PREAMBLE (tier 1) -->
<!-- preamble:env -->
Resolve the project slug ONCE at entry: `slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")` and reuse it for every per-project store path (profile/timeline/learnings under projects/{slug}/).
Voice: lead with the point, concrete, no AI-vocab. Completion status: DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT.
<!-- /PREAMBLE -->

A safety guard, not a pipeline phase. Every Bash command is inspected; destructive
patterns prompt a confirmation the user can accept. careful = ask (soft); freeze = deny (hard).

## Core Principles
- Soft guard: destructive patterns prompt confirmation (user may proceed), unlike
  /freeze which hard-denies writes outside the boundary.
- Non-blocking: non-Bash tools and benign commands pass immediately (`{}`).
- Respects intent: `--force-with-lease` is NOT flagged (known safe git pattern);
  build-artifact paths (node_modules/dist/.next/build/…) are whitelisted for rm -rf.

## Usage Scope
- Always active once installed (registered as a PreToolUse(Bash) hook).
- Covers: rm -rf (non-whitelist), DROP TABLE, force push, git reset --hard,
  kubectl/docker delete.
- Not applicable: non-Bash tools, git force-with-lease, build-artifact cleanup.
- How to disable: remove the matching PreToolUse entry from this skill's frontmatter `hooks` field.

## Task Routing
- Called by: the hook system (this skill's frontmatter `hooks` field PreToolUse Bash), triggered on every Bash command.
- Does NOT call other SF skills.
- Paired with /freeze — careful asks, freeze denies. They complement, don't overlap.

## Module Index
- bin/sf-hook.ts — hook dispatcher (careful-check + freeze-check, shared)
- lib/write-guard.ts — checkCareful / checkFreeze logic (shared with freeze)
- this skill's frontmatter `hooks` field — PreToolUse hook registration (shared)
- skills/careful/SKILL.md.tmpl — this template

## Trigger Mechanism
- Hook-based: registered in this skill's frontmatter `hooks` field as PreToolUse(Bash) → sf-hook.ts careful-check.
- Manual: user can invoke `/careful` for the skill description, but the guard runs
  automatically on every Bash command — not just when the skill is loaded.
- Frontmatter triggers: "be careful" / "safety mode" / "小心一点" load the skill doc.

## File Structure
```
skills/careful/
├── SKILL.md.tmpl    — template source
└── SKILL.md         — built artifact
```
No scripts/ directory — careful shares bin/sf-hook.ts and lib/write-guard.ts with freeze.

## On-demand Loading
Follows Agent Skills progressive disclosure (agentskills.io/specification):
1. Metadata tier (~100 tokens): name + description loaded at startup
2. Instructions tier (<5000 tokens): this SKILL.md body, loaded when skill activates
3. Resources tier: lib/write-guard.ts + this skill's frontmatter `hooks` field read on demand

SF extension: preamble-tier:1.

## Resource Layering
- Hook layer: this skill's frontmatter `hooks` field + bin/sf-hook.ts (machine judgment — runs on every Bash,
  checks command string against destructive patterns, no LLM dependency).
- Script layer: lib/write-guard.ts (checkCareful logic — PASS or ASK, deterministic regex).
- Template layer: skills/careful/SKILL.md.tmpl (LLM guidance — how to configure/disable).
- External dependency: none.

## Script Fallback
The hook + checkCareful degrade paths:
- no command / non-Bash → PASS (`{}`) — guard is silent.
- matched destructive pattern → ASK (`{ permissionDecision: "ask", message }`).
- rm -rf on whitelisted build-artifact dirs → PASS.
- unparseable command → PASS (fail-open — the hook must not block normal operation).
- How to disable: remove the matching PreToolUse entry from this skill's frontmatter `hooks` field.

## Enforcement (runs on every Bash via the plugin hook in `this skill's frontmatter `hooks` field`)
The plugin registers a PreToolUse(Bash) hook → `bun ${CLAUDE_PLUGIN_ROOT}/skills/careful/scripts/check-careful.ts`,
which parses the hook JSON and calls `checkCareful` (lib/write-guard.ts):
- no command / non-Bash → PASS (`{}`)
- matched destructive pattern → `{ permissionDecision: "ask", message }` (user may proceed)
rm -rf only passes for build-artifact whitelist (node_modules/dist/.next/build/...); any real
path, `..`, or shell operator → ask. `--force-with-lease` is not flagged.

Implementation note: `sf-hook.ts` + `write-guard.ts` stay minimal — no heavy engine import (this
runs once per command). How to disable: remove the matching PreToolUse entry from `this skill's frontmatter `hooks` field`.
