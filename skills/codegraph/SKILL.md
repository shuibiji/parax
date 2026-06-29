---
name: codegraph
description: |
  Code structure fact accelerator over the external codegraph MCP
  (npx @colbymchenry/codegraph). Provides deterministic callers/callees/
  impact/file-tree facts for architecture audit, coupling analysis, and
  pre-refactor exploration. Use when asked to "explore code structure",
  "find dependencies", "check impact", or when plan/arch-review/review
  need code facts.
allowed-tools:
  - Bash
  - Read
triggers:
  - codegraph
  - code structure
  - explore code
preamble-tier: 2
metadata:
  version: "1.0.0"
compatibility:
  requires: codegraph MCP (npx @colbymchenry/codegraph), .codegraph/ index
---

<!-- PREAMBLE (tier 2) -->
<!-- preamble:env -->
Self-check: verify `${CLAUDE_PLUGIN_ROOT}` exists and contains a `bin/` directory.
If not → stop. "Plugin not installed."
Resolve the project slug ONCE at entry:
`slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")`
and reuse it for every per-project store path: learnings + plan/case/review files
(flat) under `~/.parax/projects/{slug}/`. The slug is the stable key across sessions.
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
## Pipeline

parax work flows through a fixed-phase pipeline. Each phase has a corresponding
skill and consumes specific artifacts (flat files) in the project dir
`~/.parax/projects/<slug>/`.

`plan → autoplan → case → implement → review`

- **plan** — the only writer of the plan file.
- **autoplan** — dispatches sub-reviews inline; writes unified `## REVIEW REPORT` to plan.md.
- **plan-review** — 7-dimension audit; each finding → AskUserQuestion → Edit plan.md directly.
- **arch-review** — 6-dimension technical audit; same interactive Edit pattern.
- **case** — writes the per-branch case file.
- **implement** — one plan = one branch.
- **review** — per-plan code review; writes review-{dt}.md; APPROVE unlocks done.

On high-risk ambiguity (architecture choices, data model decisions, destructive
operation scope, missing critical context): stop immediately, state the ambiguity
in one sentence, present 2-3 options with trade-offs, and ask the user.
## Routing Setup

First run, once per project: if the project root CLAUDE.md has no
`## Skill routing` section AND no marker file at
`~/.parax/projects/{slug}/routing-declined` exists, offer
(AskUserQuestion) to add the routing block.

- Accept → append the block below to `./CLAUDE.md` (optionally git add + commit).
- Decline → `touch ~/.parax/projects/{slug}/routing-declined`.

Skip silently if already present or declined.

The routing block to append:

```markdown
## Skill routing

When the user's intent matches a phase below, invoke the matching parax skill.

Routing rules:
- plan → invoke /parax:plan
- autoplan → invoke /parax:autoplan
- case → invoke /parax:case
- implement → invoke /parax:implement
- review → invoke /parax:review
- learn → invoke /parax:learn
```
## Context Recovery

On resume or after compaction, restore work state from the filesystem — state is
the plan files + git, never a separate registry:

1. **Which plan** —
   `branch_raw=$(git branch --show-current)`
   If empty (detached HEAD): warn the user, STOP — plans are branch-keyed.
   Otherwise, sanitize and grep for plans keyed to this branch:
   `branch_safe=$(bun -e "const {sanitizeBranch}=require('${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts');process.stdout.write(sanitizeBranch(process.argv[1]||''))" "$branch_raw")`
   `ls -t ~/.parax/projects/<slug>/*-plan-*.md 2>/dev/null | grep -E -- "-${branch_safe}-plan-[0-9]{8}-[0-9]{6}\.md$" | head -1`
   → the current plan on the branch you are on. `grep -E` anchors on the sanitized
   branch name + a `YYYYMMDD-HHMMSS` datestamp, which filters to THIS branch AND
   naturally excludes `{branch_safe}-case.md` files. Empty = nothing in flight here.

2. **What phase** — look at that plan's files + git:
   - `plan.md` → planned (locked why-snapshot).

## Completeness

AI makes completeness cheap, so the complete thing is the goal. Recommend full
coverage (tests, edge cases, error paths). The only thing out of scope is genuinely
unrelated work; flag that as separate scope, never as an excuse for a shortcut.

When options differ in coverage, include `Completeness: X/10` (10 = all edge
cases, 7 = happy path, 3 = shortcut). When options differ in kind, write:
`Note: options differ in kind, not coverage — no completeness score.`
Do not fabricate scores.
## Context Health

During long-running skill sessions, periodically write a brief `[PROGRESS]` summary:
done, remaining, unexpected findings.

If you are looping on the same diagnostic, same file, or the same failed approach,
STOP and reassess. Progress summaries must NEVER mutate git state.
<!-- /PREAMBLE -->

A soft MCP adapter, not a pipeline phase. Wraps the external codegraph MCP
for deterministic code structure facts. Present output verbatim; do not summarize.

## Core Principles
- codegraph is a structure-fact accelerator, not a judge. It provides
  "who calls what" and "what breaks if I change this" — it does not render
  architecture verdicts.
- Prefer codegraph when available; degrade to Read/grep when unavailable;
  never block the pipeline.
- Edges are approximate — cross-file resolution is language-dependent and
  below 100% for most languages (TypeScript ~95.8% per codegraph's published
  benchmark; lowest is Liquid at 73.8%). Synthesized edges are marked
  provenance:heuristic — treat as clues, not proof.
- Source code from codegraph_explore is Read-equivalent (read from disk
  byte-for-byte). Do NOT Read files codegraph already showed.

## Usage Scope
Which skills call codegraph, and how deep. Depth tracks what the work touches, not a label:
go deeper when it touches existing code broadly (a restructure or a wide change), stay shallow
when adding a fresh capability that only hooks onto existing points.

  plan Step 1        — find existing implementations to reuse; find what to change and who depends on it
  plan-review ①      — confirm no reinvention; direction-vs-existing conflicts
  arch-review S1/S2   — architecture review; impact on existing architecture; before/after coupling on a restructure (deepest)
  case Step 2   — current-behaviour baseline (deeper on a restructure: characterization/invariant case)
  implement Step 2/3 — code entry points and structure (deeper on a restructure: baseline + sequencing)
  review             — changed-code structure review
  audit (no plan doc)— callers/callees/impact + explore over the target area: map structure, coupling, blast radius directly
  user-direct        — /codegraph for free exploration (explore|search|callers|callees|impact|node|files)

Not applicable:
  - Requirements documents (codegraph reads code, not requirements)
  - Judging code quality (codegraph gives structure, not aesthetics)
  - Code just written and not yet indexed (codegraph file watcher has ~2s debounce)

## Task Routing
Called by: plan (Step 1), plan-review (①), arch-review (S1/S2),
  case (Step 2), implement (Step 2/3), review (audit mode).
User can invoke /codegraph directly.
codegraph does NOT call other parax skills.
Decoupled from the external codex adapter (\`bin/parax-codex.ts\`) — both
are independent external-tool adapters.

## Module Index
- bin/parax-codegraph.ts — probe (db existence + freshness + language)
- skills/codegraph/references/tool-outputs.md — real tested output examples for all 7 tools
- bin/parax-codex.ts — codex probe + shared types (pre-existing)
- skills/codegraph/SKILL.md.tmpl — this template

## Trigger Mechanism
- Manual: user types /codegraph, or mentions "codegraph"/"code structure"/"explore code"
- Automatic: called by 6 pipeline skills at the steps listed in Task Routing
- Bare /codegraph (no args): list the 7 available tools, ask what the user wants to explore
- Agent Skills standard: description field helps LLM auto-detect relevance

## File Structure
skills/codegraph/
├── SKILL.md.tmpl          — template source (what you are reading)
├── SKILL.md               — built artifact (auto-generated by build-skills.ts)
└── references/
    └── tool-outputs.md     — real tested output examples (load on demand)
bin/parax-codegraph.ts    — probe command
bin/parax-codex.ts — codex probe + shared types (pre-existing)

## On-demand Loading
Follows Agent Skills progressive disclosure (agentskills.io/specification):

1. Metadata tier (~100 tokens): name + description loaded at startup for all skills
2. Instructions tier (<5000 tokens): this SKILL.md body, loaded once when skill activates
3. Resources tier (as needed): bin/parax-codegraph.ts spawned on demand;
   references/tool-outputs.md read on demand

parax extension: preamble-tier:2 (environment variables + paths live in preamble).

## Resource Layering
- Script layer: bin/parax-codegraph.ts + bin/parax-codex.ts
  (machine judgment — db/freshness/language, no LLM dependency)
- Template layer: skills/codegraph/SKILL.md.tmpl
  (LLM guidance — which tool to use, how to combine them)
- External dependency: codegraph MCP
  (user-installed via npx @colbymchenry/codegraph; parax does not bundle it)

## Script Fallback
Probe exit codes (bin/parax-codegraph.ts):

| Exit | Condition | Consumer behavior |
|------|-----------|-------------------|
| 0 | db exists + fresh | may use codegraph MCP |
| 1 | .codegraph/ missing or db not found | warn; fallback to Read/grep |
| 2 | db exists but behind the working tree (a source file is newer than the index) | warn "run codegraph sync"; use with caution |

The probe reports `languages` (detected grammars) for information only; it does
not judge whether the project's language is covered. An unsupported language
degrades naturally at query time (codegraph MCP returns empty results → fall
back to Read/grep), so the probe does not emit a separate verdict for it.

All non-zero exits are ADVISORY — the probe never blocks the pipeline (Constraint C1).
JSON: {available, exitCode, reason, dbExists, stale, languages}.

Degrade paths:
  - No .codegraph/ → prompt: run codegraph init; fallback to Read/grep
  - Stale index (a source file newer than the index) → prompt: run codegraph
    sync; use existing data (not broken). Note: mtime-based heuristic — it does
    not catch file deletions or mtime-preserving edits (touch -r, archive
    extraction); submodule-internal files are not inspected.
  - codegraph MCP tools absent from session (not installed / startup latency)
    → natural degrade to Read/grep (agent default behavior)
  - Incomplete results (cross-file resolution <100%)
    → treat as clues; cross-verify critical call relationships with Read/grep
  - MCP startup latency (~2–3s): MCP may not be ready on first turn
    → first-turn miss → degrade; retry codegraph_status on subsequent turns

---

## Step 0 — Probe
Run `bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-codegraph.ts [root]`.
This is the single scripted authority for codegraph availability.
Consume the exit code per the Script Fallback table above.
Never block the pipeline on probe result — all non-zero exits are advisory.

## Step 1 — Tool quick reference

| Tool | Purpose | Use when |
|------|---------|----------|
| explore | Source code by symbol/file, grouped by file; blast radius + flow | "How does this work?" — PRIMARY, call FIRST |
| node | Full body + signature + trail for ONE symbol; all overloads | After explore, need one symbol's complete source |
| callers | Who calls this symbol (list: name, file:line) | Find coupling IN |
| callees | What this symbol calls (list: name, file:line) | Find coupling OUT |
| impact | What changing this symbol affects (file-level groups) | Pre-refactor blast radius |
| search | Symbol locations by name (file:line, may include signature) | Find where something is defined |
| files | Directory tree with language + symbol counts per file | Global project overview |

For detailed output examples, read references/tool-outputs.md.

Note: codegraph_explore returns Read-equivalent source — do NOT Read files
it has already shown. If explore shows a file, treat it as already read.

## Step 2 — Scenario recipes

Explore existing code:
  explore (overview) → node (deep-dive key functions) → callers/callees (dependencies)

Pre-refactor assessment:
  impact (blast radius) → callers (who depends on it) → explore (read related code)

Architecture audit:
  files (global tree) → callers/callees (find high fan-in/fan-out hotspots)
  → explore (read the hotspots)

Duplicate check (plan-review D0):
  search (by name) → explore (read candidates) → callers (verify actually used)

## Step 3 — As a called skill
Call codegraph_status to confirm MCP is available.
Unavailable → return "unavailable"; caller degrades (do NOT halt caller).
Available → select tools per scenario recipe → present output verbatim.

After presenting output, add one limitation note (from codegraph's own docs):
"Edges are approximate (cross-file resolution <100% for TypeScript).
Dynamic dispatch, reflection, and DI may miss edges. Cross-verify critical
call relationships with Read/grep."

_Capture learnings_: if you found a durable, non-generic insight this session, log it:

```bash
bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts log <slug> '{"type":"TYPE","key":"SHORT-KEY","insight":"one-line description","confidence":8,"source":"observed","files":["path/to/file"]}'
```

**Types:** `pattern` (reusable), `pitfall` (avoid), `preference` (user-stated, no decay), `architecture` (structural), `tool` (library/framework), `operational` (env/CLI/workflow), `investigation` (root cause finding). **Confidence:** 1-10. **Source:** `observed` | `inferred` | `user-stated` | `cross-model` — user-stated and cross-model never decay. Skip filler — one real insight > ten generic notes.
