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
  tenet-type: auxiliary
  tenet-module: learn
  version: "1.0.0"
---

<!-- PREAMBLE (tier 1) -->
<!-- preamble:env -->
Self-check: verify `${CLAUDE_PLUGIN_ROOT}` exists and contains a `bin/` directory.
If not → stop. "Plugin not installed."
Resolve the project slug ONCE at entry:
`slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")`
and reuse it for every per-project store path: learnings + plan folders
under `~/.tenet/projects/{slug}/`. The slug is the stable key across sessions.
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
step writes it via `bin/parax-learning.ts search (read) + bin/parax-learning.ts log (write)`; this reads/maintains it.

## When to invoke this skill

Review, search, prune, and export what SF has learned across sessions.
Use when asked to "what have we learned", "show learnings", "prune stale learnings",
"export learnings", or "查经验".
Proactively suggest when the user asks about past patterns or wonders "didn't we
fix this before?"

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

The learnings store is at `~/.tenet/projects/<slug>/learnings.jsonl`
(a JSONL file with type/key/confidence fields). Read operations go through the
search script; write operations use the log script:

```bash
bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts search (read) + bin/parax-learning.ts log (write) <sub> <slug> [arg]
bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts log <slug> <json>
```

## Operations

| Command | What it does |
|---------|-------------|
| `/learn search <query>` | Search by keyword (token-OR over key + insight + files; filter a type with `--type <T>`). Returns the matching records as JSON, sorted by effective confidence (decay affects ordering only; each record still carries its stored `confidence`) |
| `/learn stats` | Show entry count + by-type distribution + confidence overview |
| `/learn export` | Render full store as a markdown digest |
| `/learn prune` | Drop stale or low effective-confidence entries; returns `{kept, removed}` |
| Browse recent | No `browse` subcommand exists — run `search` with an empty query (returns all, sorted), or `export` for a readable digest. |

Present results in a readable table. When a matching entry informs a step
elsewhere, note "Prior learning applied: [key] (conf N, date)".

## Manual add

The user wants to manually add a learning. Use AskUserQuestion to gather:
type (pattern / pitfall / preference / architecture / tool / operational /
investigation), a short key, the insight (one sentence), confidence (1-10),
and optional related files. Then log it via the log script (schema-validated
append):

```bash
bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts log <slug> '<json>'
```

## Script details

`bin/parax-learning.ts search (read) + bin/parax-learning.ts log (write)` — read side (search/stats/export/prune):
- exit 0 → results on stdout
- invalid subcommand → exit 1
- missing learnings file → search/stats/export return empty (not an error);
  prune returns `{kept:0, removed:0}`

`bin/parax-learning.ts search (read) + bin/parax-learning.ts log (write)` — write side (schema-validated append, shared by every skill):
- exit 0 → record appended
- invalid/rejected → non-zero exit

Shared libs: `lib/jsonl-store.ts` (JSONL I/O + injection sanitization),


Config introspection: read `~/.tenet/config.json` directly — list keys with their values and sources.
Config write: use `bin/parax-config.ts set` (closed-set key+value validation, persisted to config.json).

Learning export: read learnings.jsonl, render as a markdown table with columns type/key/confidence/insight.
Learning stats: count entries by type, compute average confidence, report distribution.
Learning prune: filter stale or low-confidence entries, report `{kept, removed}` counts.
