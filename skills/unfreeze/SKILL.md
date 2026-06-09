---
name: unfreeze
description: |
  Lift the directory freeze set by /freeze. Deletes the state file; takes effect
  immediately. Idempotent (no active freeze = no-op).
  Use when asked to "unfreeze", "unlock dir", 解冻, 取消冻结.
allowed-tools:
  - Bash
  - Read
triggers:
  - unfreeze / unlock dir
  - 解冻 / 取消冻结
preamble-tier: 1
metadata:
  sf-type: auxiliary
  sf-module: unfreeze
  version: "1.0.0"
---

<!-- PREAMBLE (tier 1) -->
<!-- preamble:env -->
Resolve the project slug ONCE at entry: `slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")` and reuse it for every per-project store path (profile/timeline/learnings under projects/{slug}/).
Voice: lead with the point, concrete, no AI-vocab. Completion status: DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT.
<!-- /PREAMBLE -->

Lift the write-freeze. Idempotent — no active freeze = no-op.

## Core Principles
- Idempotent: removing a non-existent freeze is a no-op, not an error.
- Immediate: once the state file is deleted, the enforcement hook releases all paths.
- Complement to /freeze — the pair sets and removes a directory write-boundary.

## Usage Scope
- Manual user invocation only (`/unfreeze`). No automatic trigger, no pipeline role.
- Pair with /freeze: one sets the boundary, the other lifts it.
- Not applicable: permanent lockdown (there is no persistent policy beyond the state file).

## Task Routing
- Called by: the user directly (`/unfreeze`).
- Does NOT call other SF skills.
- Paired with freeze (they share no state but operate on the same freeze-dir.txt).

## Module Index
- No dedicated scripts — pure LLM instruction (read + delete a known file).
- `lib/store.ts` — shared store path used by freeze/unfreeze (read-only reference).
- hooks/hooks.json — the enforcement hook that freeze registers; unfreeze removes the restriction by deleting the state file.

## Trigger Mechanism
- Manual: user types `/unfreeze` or mentions trigger phrases (unfreeze / unlock dir / 解冻).
- No automatic activation — this is a deliberate user action.

## File Structure
```
skills/unfreeze/
├── SKILL.md.tmpl    — template (what you are reading)
└── SKILL.md         — built artifact
```
No scripts/ directory — this skill has no dedicated code.

## On-demand Loading
Follows Agent Skills progressive disclosure (agentskills.io/specification):
1. Metadata tier (~100 tokens): name + description loaded at startup
2. Instructions tier (<5000 tokens): this SKILL.md body, loaded when skill activates
3. Resources tier: lib/store.ts read on demand (shared)

SF extension: preamble-tier:1.

## Resource Layering
- Template layer: SKILL.md.tmpl (LLM guidance — read state, delete file, confirm).
- Shared dependency: lib/store.ts (freeze-dir.txt path), hooks/hooks.json (enforcement hook).
- No script layer — the operation is a file delete (LLM performs it via Bash).

## Script Fallback
No scripted probe or exit codes — the operation is purely LLM-instructed:
- No state file → "no active freeze, nothing to do" (no-op success).
- State file present → delete it; enforcement hook sees no state and passes all paths.
- Store path missing/broken → report and stop (fail-safe: do not fabricate a path).

## Step 1 — Read state
Read `freeze-dir.txt` (`lib/store.ts`; missing = empty).

## Step 2 — Lift
No state → "no active freeze, nothing to do" (no-op). Else delete `freeze-dir.txt`
(the enforcement hook then passes all paths). Confirm: lifted, effective immediately.
