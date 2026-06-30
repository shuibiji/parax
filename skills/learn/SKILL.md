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
  - Write
  - Edit
  - AskUserQuestion
  - Glob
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

# per-project 存储根:routing-declined / deferred.md / plan 文件等都落在此,
# 后续步骤用裸 touch/重定向写入,先建好父目录,避免首次运行(目录尚不存在)写入即崩
mkdir -p ~/.parax/projects/"$SLUG"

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
_EXPLAIN_LEVEL=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-config.ts get explain_level 2>/dev/null || echo "default")
if [ "$_EXPLAIN_LEVEL" != "default" ] && [ "$_EXPLAIN_LEVEL" != "terse" ]; then _EXPLAIN_LEVEL="default"; fi
echo "EXPLAIN_LEVEL: $_EXPLAIN_LEVEL"

# 项目 git 根目录:子代理派发时必须传这个——否则子代理 cwd 可能是
# 插件仓库而非目标项目,plan 里相对路径引用的代码文件就无法解析
REPO_ROOT=$(git rev-parse --show-toplevel 2>/dev/null || echo "")
# stderr 已在 rev-parse 里吞掉,但某些 git 版本仍可能漏:fatal 信息无伤大雅
echo "REPO_ROOT: $REPO_ROOT"

# session 标记(用于统计并发会话数)
mkdir -p ~/.parax/sessions
touch ~/.parax/sessions/"$PPID"
```
Preamble bash has verified the plugin and set `$SLUG` (project slug).
Use `$SLUG` for all per-project store paths: `~/.parax/projects/$SLUG/`.
## Voice

Direct, concrete, builder-to-builder. Name the file, function, command, and user-visible impact. No filler.

No em dashes. No AI vocabulary: delve, crucial, robust, comprehensive, nuanced, multifaceted. Never corporate or academic. Short paragraphs. End with what to do.

The user has context you do not. Cross-model agreement is a recommendation, not a decision. The user decides.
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

### Trusted field (future cross-project gate)

Each learning has a `source` field: `observed` (AI noticed a pattern),
`user-stated` (human explicitly declared), `inferred` (AI deduced from
context), or `cross-model` (from another model's output). When
**cross-project search** is added (searching learnings from other parax
projects), only `user-stated` entries should cross the project boundary.
This prevents AI-generated learnings from one project from silently
influencing reviews in another — a prompt-injection vector.

This is enforced by a `trusted` boolean field derived on write:
`trusted = (source === 'user-stated')`. The cross-project search gate is
an **allowlist** (`trusted === true`), not a denylist — legacy entries
missing the field are excluded.

SF does not yet have cross-project search, so the `trusted` field is not
yet persisted. When cross-project search is added, `logLearning` must
derive `trusted` at write time, and the search path must filter on it.

## Operations

`bin/parax-learning.ts` provides two machine subcommands:

| Subcommand | Usage |
|-----------|-------|
| `search <slug> [query]` | Token-OR search over key + insight + files. Options: `--type <T>` to filter by type, `--limit N` to cap results. Returns matching records as JSON, sorted by effective confidence. |
| `log <slug>` | Read a single-line JSON record from command-line argument or stdin, validate schema, and append to learnings.jsonl. |

The remaining operations (stats, export, prune) are LLM-read — they have no
dedicated subcommand. Read `learnings.jsonl` directly and compute:

| Operation | How |
|-----------|-----|
| stats | Read the file, count entries by type, compute average confidence, report distribution. |
| export | Read the file, render as a markdown table with columns type/key/confidence/insight. |
| prune | See **Prune** section below. |
| browse recent | Run `search` with an empty query (returns all, sorted by effective confidence). |

Present results in a readable table. When a matching entry informs a step
elsewhere, note "Prior learning applied: [key] (conf N, date)".

## Prune

Check learnings for staleness and contradictions.

```bash
SLUG=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)" 2>/dev/null || echo "unknown")
bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts search "$SLUG" --limit 100 2>/dev/null || echo "No learnings yet."
```

The search output is JSON — each record carries `_effectiveConfidence` computed
with the standard decay formula (observed/inferred lose 1pt per 30 days).
This is a **display signal** for user awareness, NOT an auto-delete trigger.

For each learning in the output:

1. **File existence check:** If the learning has a `files` field, check whether those
   files still exist in the repo using Glob. If any referenced files are deleted, flag:
   "STALE: [key] references deleted file [path]"

2. **Contradiction check:** Look for learnings with the same `key` but different or
   opposite `insight` values. Flag: "CONFLICT: [key] has contradicting entries --
   [insight A] vs [insight B]"

Present each flagged entry via AskUserQuestion:
- A) Remove this learning
- B) Keep it
- C) Update it (I'll tell you what to change)

For removals, read the learnings.jsonl file and remove the matching line, then write
back. For updates, append a new entry with the corrected insight (append-only, the
latest entry wins).

Confidence decay is NEVER used to auto-delete — it only drives sort order and
display in search results. Only items the user explicitly chooses to remove
(via AskUserQuestion) are deleted.

## Manual add

The user wants to manually add a learning. Use AskUserQuestion to gather:
type (pattern / pitfall / preference / architecture / tool / operational /
investigation), a short key, the insight (one sentence), confidence (1-10),
and optional related files. Then log it:

```bash
SLUG=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)" 2>/dev/null || echo "unknown")
bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts log "$SLUG" '{"type":"pattern","key":"<key>","insight":"<one sentence>","ts":"<ISO-8601>","confidence":<N>,"source":"user-stated"}' || echo "Failed to log learning — check slug and JSON format, then retry"
```

The `log` subcommand validates the JSON schema and appends via
`lib/jsonl-store.ts` (which handles tilde expansion, directory creation,
and injection sanitization on the insight field). Slug is required — an
empty slug is rejected.