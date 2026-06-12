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
  sf-type: auxiliary
  sf-module: learn
  version: "1.0.0"
---

<!-- PREAMBLE (tier 1) -->
<!-- preamble:env -->
Resolve the project slug ONCE at entry:
`slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")`
and reuse it for every per-project store path: learnings + requirement folders
under `~/.strictest-father/projects/{slug}/`. The slug is the stable key across sessions.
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

## Karpathy Guidelines

**1. Think Before Coding** — State assumptions explicitly. If unclear, stop. Name
what is confusing. Ask. Surface tradeoffs, don't pick silently.

**2. Simplicity First** — Minimum code. No features beyond what was asked. No
abstractions for single-use code. If 200 lines could be 50, rewrite it.

**3. Surgical Changes** — Touch only what you must. Don't "improve" adjacent code.
Match existing style. If you notice unrelated dead code, mention it — don't delete
it unless asked.

**4. Goal-Driven Execution** — Turn tasks into verifiable goals. Define success
criteria upfront. Loop until verified.
## Completion Status Protocol

When completing a skill workflow, report status using one of:
- **DONE** — completed with evidence.
- **DONE_WITH_CONCERNS** — completed, but list concerns.
- **BLOCKED** — cannot proceed; state blocker and what was tried.
- **NEEDS_CONTEXT** — missing info; state exactly what is needed.

Escalate after 3 failed attempts, uncertain security-sensitive changes, or scope
you cannot verify. Format: `STATUS`, `REASON`, `ATTEMPTED`, `RECOMMENDATION`.
<!-- /PREAMBLE -->

Query and maintain the project's learnings store. Each skill's capture
step) writes it via `bin/sf-learnings-log.ts`; this reads/maintains it.

## When to invoke this skill

Review, search, prune, and export what SF has learned across sessions.
Use when asked to "what have we learned", "show learnings", "prune stale learnings",
"export learnings", or "查经验".
Proactively suggest when the user asks about past patterns or wonders "didn't we
fix this before?"

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-search.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

The learnings store is at `~/.strictest-father/projects/<slug>/learnings.jsonl`
(a JSONL file with type/key/confidence fields). Read operations go through the
search script; write operations use the log script:

```bash
bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-search.ts <sub> <slug> [arg]
bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-log.ts <slug> <json>
```

## Operations

| Command | What it does |
|---------|-------------|
| `/learn search <query>` | Search by keyword (token-OR over type+key+insight+files); returns JSON with effective-confidence decay |
| `/learn stats` | Show entry count + by-type distribution + confidence overview |
| `/learn export` | Render full store as a markdown digest |
| `/learn prune` | Drop stale or low effective-confidence entries; returns `{kept, removed}` |
| `/learn browse` | List recent entries (default, no subcommand) |

Present results in a readable table. When a matching entry informs a step
elsewhere, note "Prior learning applied: [key] (conf N, date)".

## Manual add

The user wants to manually add a learning. Use AskUserQuestion to gather:
type (pattern / pitfall / preference / architecture / tool / operational /
investigation), a short key, the insight (one sentence), confidence (1-10),
and optional related files. Then log it via the log script (schema-validated
append):

## Script details

`bin/sf-learnings-search.ts` — read side (search/stats/export/prune):
- exit 0 → results on stdout
- invalid subcommand → exit 1
- missing learnings file → search/stats/export return empty (not an error);
  prune returns `{kept:0, removed:0}`

`bin/sf-learnings-log.ts` — write side (schema-validated append, shared by every skill):
- exit 0 → record appended
- invalid/rejected → non-zero exit

Shared libs: `lib/store.ts` (JSONL I/O + injection sanitization),
`lib/learnings.ts` (types).
