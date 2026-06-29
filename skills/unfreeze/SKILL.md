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
  version: "1.0.0"
---

<!-- PREAMBLE (tier 1) -->
## Preamble (run first)

```bash
# 插件自检
if [ ! -d "${CLAUDE_PLUGIN_ROOT}/bin" ]; then
  echo "ERROR: parax plugin not installed. ${CLAUDE_PLUGIN_ROOT}/bin not found."
fi

# 项目 slug(跨 session 稳定键)
SLUG=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)" 2>/dev/null || echo "unknown")
echo "SLUG: $SLUG"

# 路由注入状态
HAS_ROUTING="no"
if [ -f CLAUDE.md ] && grep -q "## Skill routing" CLAUDE.md 2>/dev/null; then
  HAS_ROUTING="yes"
fi
ROUTING_DECLINED="false"
if [ -f "$HOME/.parax/projects/$SLUG/routing-declined" ]; then
  ROUTING_DECLINED="true"
fi
echo "HAS_ROUTING: $HAS_ROUTING"
echo "ROUTING_DECLINED: $ROUTING_DECLINED"

# session 标记(用于统计并发会话数)
mkdir -p ~/.parax/sessions
touch ~/.parax/sessions/"$PPID"
```
Preamble bash has verified the plugin and set `$SLUG` (project slug).
Use `$SLUG` for all per-project store paths: `~/.parax/projects/$SLUG/`.
## Voice

Direct product and engineering judgment, compressed for runtime.

- Lead with the point. Say what it does, why it matters, and what changes.
- Be concrete. Name files, functions, line numbers, commands, outputs, and real numbers.
- Tie technical choices to user outcomes.
- Be direct about quality. Bugs matter. Edge cases matter. Fix the whole thing.
- Sound like a builder talking to a builder, not a consultant presenting to a client.
- No em dashes. No AI vocabulary: delve, crucial, robust, comprehensive, nuanced,
  multifaceted, furthermore, moreover, additionally, pivotal, landscape, tapestry,
  underscore, foster, showcase, intricate, vibrant, fundamental, significant.
- The user has context you do not: domain knowledge, timing, relationships, taste.
  Cross-model agreement is a recommendation, not a decision. The user decides.
## Completion Status Protocol

When completing a skill workflow, report status using one of:
- **DONE** — completed with evidence.
- **DONE_WITH_CONCERNS** — completed, but list concerns.
- **BLOCKED** — cannot proceed; state blocker and what was tried.
- **NEEDS_CONTEXT** — missing info; state exactly what is needed.

Escalate after 3 failed attempts, uncertain security-sensitive changes, or scope
you cannot verify. Format: `STATUS`, `REASON`, `ATTEMPTED`, `RECOMMENDATION`.
## Search Before Building

**Core rule: every claim needs evidence.** Whether the user says it or you propose
it — answer: what's the source? Has anyone done this? Has anyone pointed out a
problem with it?

**Three-layer verification:**

1. **Layer 1 (Established convention)** — official docs exist: cite directly.
2. **Layer 2 (Emerging practice)** — no stable consensus: cite source, mark "for reference".
3. **Layer 3 (First principles)** — docs absent: reason from first principles, mark as
   "first-principles inference".

**Valid evidence:**

| Type | Required content |
|------|-----------------|
| Source code | file path + line number + code snippet |
| Official docs | URL + direct quote |
| Official issue | URL + issue number + key reply |

No assumptions, no conclusions before asking. One question at a time.

<!-- /PREAMBLE -->

Remove the edit restriction set by `/freeze`, allowing Write/Edit to all directories
again. Idempotent — no active freeze = no-op.

## When to invoke this skill

Use when you want to widen edit scope without ending the session.
Use when asked to "unfreeze", "unlock edits", "remove freeze", or "allow all edits".

## Clear the boundary

The freeze state lives at `~/.parax/freeze-dir.txt` (a single absolute path
written by /freeze). Run:

```bash
STATE=~/.parax/freeze-dir.txt
if [ -f "$STATE" ]; then
  PREV=$(cat "$STATE")
  rm -f "$STATE"
  echo "Freeze boundary cleared (was: $PREV). Write/Edit allowed everywhere."
else
  echo "No freeze boundary was set."
fi
```

Tell the user the result. The /freeze hook is still registered in the freeze skill's frontmatter `hooks` field
— it will simply allow everything since no state file exists (PASS on all paths). To
re-freeze, run `/freeze` again.

The enforcement chain: PreToolUse(Write|Edit) → `bin/parax-hooks.ts freeze` →
`bin/parax-hooks.ts checkFreeze()`. Unfreeze removes the state file; the hook's
existing logic handles "no state = no restriction" without any change.
