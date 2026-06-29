---
name: learn
description: |
  Learnings query/maintenance interface over learnings.jsonl. Browse / search /
  stats / export / prune. The read side of the cross-session learning loop that
  each skill's capture-learnings step writes. Not a pipeline phase.
  Use when asked to "search learnings", "what have we learned", "prune learnings".
allowed-tools:
  - Bash
  - Read
triggers:
  - search learnings
  - what have we learned
  - 查经验 / 清理经验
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

Query and maintain the project's learnings store. Each skill's capture

step writes via `bin/parax-learning.ts log`; this skill reads and maintains.

## When to invoke this skill

Review, search, prune, and export what parax has learned across sessions.
Use when asked to "what have we learned", "show learnings", "prune stale learnings",
"export learnings", or "查经验".
Proactively suggest when the user asks about past patterns or wonders "didn't we
fix this before?"

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts search <slug> <query>` (query = this skill's domain — e.g. `plan`, `arch-review`, `implement`). Use `--limit 5` for focused recall. Note "Learning applied: [key] (conf N)" when one informs a step.

The learnings store is at `~/.parax/projects/<slug>/learnings.jsonl`
(a JSONL file with type/key/confidence/ts fields).

## Operations

`bin/parax-learning.ts` provides two machine subcommands:

| Subcommand | Usage |
|-----------|-------|
| `search <slug> [query]` | Token-OR search over key + insight + files. Options: `--type <T>` to filter by type, `--limit N` to cap results. Returns matching records as JSON, sorted by effective confidence. |
| `log <slug>` | Read a single-line JSON record from stdin, validate schema, and append to learnings.jsonl. |

The remaining operations (stats, export, prune) are LLM-read — they have no
dedicated subcommand. Read `learnings.jsonl` directly and compute:

| Operation | How |
|-----------|-----|
| stats | Read the file, count entries by type, compute average confidence, report distribution. |
| export | Read the file, render as a markdown table with columns type/key/confidence/insight. |
| prune | Read the file, filter out records with effective confidence ≤ 0 (or records older than N days per user request), write back the kept set. Report `{kept, removed}`. |
| browse recent | Run `search` with an empty query (returns all, sorted by effective confidence). |

Present results in a readable table. When a matching entry informs a step
elsewhere, note "Prior learning applied: [key] (conf N, date)".

## Manual add

The user wants to manually add a learning. Use AskUserQuestion to gather:
type (pattern / pitfall / preference / architecture / tool / operational /
investigation), a short key, the insight (one sentence), confidence (1-10),
and optional related files. Then log it:

```bash
# Pipe JSON via stdin to avoid single-quote escaping issues with apostrophes
printf '%s\n' '{"type":"pattern","key":"<key>","insight":"<one sentence>","ts":"<ISO-8601>","confidence":<N>,"source":"user-stated"}' | bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts log <slug>
```

The `log` subcommand validates the JSON schema and appends via
`lib/jsonl-store.ts` (which handles tilde expansion, directory creation,
and injection sanitization on the insight field). Slug is required — an
empty slug is rejected.