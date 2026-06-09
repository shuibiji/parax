---
name: learn
description: |
  Learnings query/maintenance interface over learnings.jsonl. Browse / search /
  stats / export / prune. The read side of the cross-session learning loop that
  reflect writes. Not a pipeline phase.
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
Resolve the project slug ONCE at entry: `slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")` and reuse it for every per-project store path (profile/timeline/learnings under projects/{slug}/).
Voice: lead with the point, concrete, no AI-vocab. Completion status: DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT.
<!-- /PREAMBLE -->

Query and maintain the project's learnings store. reflect (and each skill's capture
step) writes it via `skills/learn/scripts/log.ts`; this reads/maintains it.

## When to invoke this skill

Review, search, prune, and export what SF has learned across sessions.
Use when asked to "what have we learned", "show learnings", "prune stale learnings",
"export learnings", or "查经验".
Proactively suggest when the user asks about past patterns or wonders "didn't we
fix this before?"

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/skills/learn/scripts/search.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

The learnings store is at `~/.strictest-father/projects/<slug>/learnings.jsonl`
(a JSONL file with type/key/confidence fields). Read operations go through the
search script; write operations use the log script:

```bash
bun ${CLAUDE_PLUGIN_ROOT}/skills/learn/scripts/search.ts <sub> <slug> [arg]
bun ${CLAUDE_PLUGIN_ROOT}/skills/learn/scripts/log.ts <slug> <json>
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

`skills/learn/scripts/search.ts` — read side (search/stats/export/prune):
- exit 0 → results on stdout
- invalid subcommand → exit 1
- missing learnings file → search/stats/export return empty (not an error);
  prune returns `{kept:0, removed:0}`

`skills/learn/scripts/log.ts` — write side (schema-validated append, shared with reflect):
- exit 0 → record appended
- invalid/rejected → non-zero exit

Shared libs: `lib/file-helpers.ts` (JSONL I/O + injection sanitization),
`lib/learnings-types.ts` (types).
