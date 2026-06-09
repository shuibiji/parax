---
name: freeze
description: |
  Directory write-freeze. Sets a directory boundary; every later Write/Edit
  outside it is hard-denied until /unfreeze. Fail-closed. Always active once set.
  Use when asked to "freeze dir", "lock dir", "restrict writes", 冻结目录.
allowed-tools:
  - Bash
  - Read
  - Write
triggers:
  - freeze dir / lock dir
  - restrict writes
  - 冻结目录 / 只允许改
preamble-tier: 1
metadata:
  sf-type: auxiliary
  sf-module: freeze
  version: "1.0.0"
---

<!-- PREAMBLE (tier 1) -->
<!-- preamble:env -->
Resolve the project slug ONCE at entry: `slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")` and reuse it for every per-project store path (profile/timeline/learnings under projects/{slug}/).
Voice: lead with the point, concrete, no AI-vocab. Completion status: DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT.
<!-- /PREAMBLE -->

Set a directory write-boundary; Write/Edit outside it is hard-denied until /unfreeze.
A safety guard, fail-closed. Note: writes via Bash (echo >, cp, sed -i) are not caught
— stated honestly, not hidden. It can also block the pipeline's own writes (that is the point).

## Core Principles
- Fail-closed: any ambiguity (corrupt boundary, relative path, "/") → DENY.
- Hard denial: user CANNOT override a freeze denial (unlike /careful which is soft-ask).
- Honest about limits: Bash writes (echo >, cp, sed -i) bypass this guard — the hook
  only covers the Write/Edit tools. Stated openly, not hidden.

## Usage Scope
- Manual: `/freeze` to set the boundary, `/unfreeze` to lift it.
- Automatic: the hook (PreToolUse Write|Edit) denies writes outside the boundary on every
  write — no need to keep the skill loaded.
- Not applicable: Bash-based writes, read operations, non-file operations.
- How to disable: remove the matching PreToolUse entry from hooks/hooks.json.

## Task Routing
- Called by: the hook system (hooks/hooks.json PreToolUse Write|Edit), triggered on every
  write attempt when a boundary is active.
- Does NOT call other SF skills.
- Paired with /unfreeze — freeze sets the boundary, unfreeze removes it.

## Module Index
- bin/sf-hook.ts — hook dispatcher (freeze-check + careful-check, shared)
- lib/write-guard.ts — checkFreeze / checkCareful logic (shared with careful)
- lib/store.ts — freeze-dir.txt path (shared with unfreeze)
- hooks/hooks.json — PreToolUse hook registration (shared)
- skills/freeze/SKILL.md.tmpl — this template

## Trigger Mechanism
- Hook-based: registered in hooks/hooks.json as PreToolUse(Write|Edit) → sf-hook.ts freeze-check.
- Manual: user invokes `/freeze` to set the boundary; `/unfreeze` to lift it.
- Frontmatter triggers: "freeze dir" / "lock dir" / "冻结目录" load the skill doc.

## File Structure
```
skills/freeze/
├── SKILL.md.tmpl    — template source
└── SKILL.md         — built artifact
```
No scripts/ directory — freeze shares bin/sf-hook.ts and lib/write-guard.ts with careful.

## On-demand Loading
Follows Agent Skills progressive disclosure (agentskills.io/specification):
1. Metadata tier (~100 tokens): name + description loaded at startup
2. Instructions tier (<5000 tokens): this SKILL.md body, loaded when skill activates
3. Resources tier: lib/write-guard.ts + lib/store.ts + hooks/hooks.json read on demand

SF extension: preamble-tier:1.

## Resource Layering
- Hook layer: hooks/hooks.json + bin/sf-hook.ts (machine judgment — runs on every Write/Edit,
  checks target path against stored boundary, no LLM dependency).
- Script layer: lib/write-guard.ts (checkFreeze logic — PASS or DENY, deterministic).
- State layer: lib/store.ts (freeze-dir.txt — the single-source boundary file).
- Template layer: skills/freeze/SKILL.md.tmpl (LLM guidance — set boundary, write state, lift).
- External dependency: none.

## Script Fallback
The hook + checkFreeze degrade paths:
- no state file → PASS (no freeze active).
- corrupt/"/"/relative boundary → DENY (fail-closed — treat as unsafe).
- state file itself → PASS (the boundary file must be writable to update/lift).
- target inside boundary → PASS.
- target outside boundary → DENY (user cannot override).
- unparseable path → DENY (fail-closed).

## Step 1 — Set the boundary
Target dir from the message, or ask. Resolve to an absolute path and verify it exists
(node:path resolve + fs.existsSync). Invalid/unresolvable → stop, write nothing.

## Step 2 — Write the state
Write `freeze-dir.txt` (single absolute path) under `~/.strictest-father/` (`lib/store.ts`).
Confirm boundary + the Bash-bypass limit + how to lift.

## Enforcement (every Write/Edit via the plugin hook in `hooks/hooks.json`)
PreToolUse(Write|Edit) → `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-hook.ts freeze-check`
→ `checkFreeze` (lib/write-guard.ts):
no state → PASS; corrupt/`/`/relative boundary → DENY (fail-closed); state file itself → PASS;
inside boundary → PASS; outside → DENY (user cannot override).
