---
name: split
description: |
  Third pipeline phase, after autoplan passes. The ONLY birthplace of the task
  ledger (tasks.jsonl): break the reviewed design into flat task rows with
  groups, deps, files and detected verify commands. Splitting is mandatory —
  no task rows means nothing downstream will execute.
  Use when asked to "split the requirement", "create the task ledger".
allowed-tools:
  - Bash
  - Read
  - Write
  - Edit
  - AskUserQuestion
triggers:
  - split the requirement
  - create task ledger
  - 拆分 / 落账
preamble-tier: 2
metadata:
  sf-type: pipeline
  sf-module: split
  version: "1.0.0"
---

<!-- PREAMBLE (tier 2) -->
<!-- preamble:env -->
Resolve the project slug ONCE at entry: `slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")` and reuse it for every per-project store path (learnings + requirement folders under projects/{slug}/).
Voice: lead with the point, concrete, no AI-vocab. Completion status: DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT.
Routing: pipeline DAG + gate order owned by lib/skill-routing.ts. On high-risk ambiguity, stop and ask (2-3 options).
Routing setup (first run, once per project): if the project root CLAUDE.md has no `## Skill routing` AND no marker file `~/.strictest-father/projects/{slug}/routing-declined` exists, offer (AskUserQuestion) to add the routing block — on accept append `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-routing-block.ts` output to ./CLAUDE.md (optionally git add+commit), on decline `touch` the marker. Skip silently if already present or declined.
Context recovery: on resume, run `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts status <slug>` for position, then read the requirement folder's artifact chain (design.md / autoplan.md / tasks.jsonl) for content. AskUserQuestion = decision brief.
<!-- /PREAMBLE -->

Turn the reviewed design into a flat task ledger. The design doc is generated,
not consumed downstream — task rows are what execute. This skill is the only
writer that creates tasks.jsonl; everything after (scenarios / implement /
review / merge gates) consumes rows, not prose.

## AskUserQuestion Format

### Tool resolution (read first)

"AskUserQuestion" can resolve to two tools at runtime: the **host MCP variant**
or the **native** Claude Code tool.

**Rule:** if any `mcp__*__AskUserQuestion` variant is in your tool list, prefer it.
If AskUserQuestion is unavailable OR a call to it fails, do NOT silently auto-decide.
Follow the **failure fallback** below.

### When AskUserQuestion is unavailable or a call fails

- **spawned** → auto-choose the recommended option. Never prose, never BLOCKED.
- **headless** → BLOCKED; stop and wait.
- **interactive** → **prose fallback**: render the decision as markdown paragraphs
  (not ✅/❌ bullets). Must include: ELI10 of the issue, per-choice Completeness
  score, and the Recommendation with `(recommended)` marker.

### Format

Every AskUserQuestion is a decision brief sent as tool_use, not prose:

```
D<N> — <one-line question title>
Project/branch/task: <1 short grounding sentence>
ELI10: <plain English, 2-4 sentences, name the stakes>
Stakes if we pick wrong: <one sentence on what breaks>
Recommendation: <choice> because <one-line reason>
Completeness: A=X/10, B=Y/10

Pros / cons:
A) <option label> (recommended)
  ✅ <pro — concrete, ≥40 chars>
  ❌ <con — honest, ≥40 chars>
B) <option label>
  ✅ <pro>
  ❌ <con>
Net: <one-line synthesis>
```

D-numbering: first question in a skill invocation is `D1`; increment yourself.

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-search.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

---

## Step 0 — Gate (machine, not judgment)

Run `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-phase-gate.ts split <slug> <req>`.
It parses the top-anchored `Verdict:` machine line in autoplan.md —
PASS / PASS_WITH_CONCERNS opens the gate, FAIL or a missing line keeps it shut
(exit 1 → stop, point the user to /autoplan). The ledger not existing yet is
normal here: first split creates it.

---

## Step 1 — Inputs

Read from the requirement folder `~/.strictest-father/projects/<slug>/<req>/`:
- `design.md` — frozen scope, constraints, red lines (read-only, never edit)
- `autoplan.md` — review concerns and the Split Draft, if the reviewers wrote one

The Split Draft is advice. The authority to cut tasks lives HERE, not in review.

---

## Step 2 — Cut tasks (granularity ruler)

Every task row must satisfy ALL of:
- touches ≤ 5-10 files (`files[]` lists them — collision + scope-check basis)
- would need ≤ 10 scenarios to specify
- independently verifiable (its `verify[]` can pass on its own)
- self-contained `why` (one line of reason + red lines; a stranger could pick it up)

Group tasks into `group` keys (ASCII-dash): one group = one branch = one
scenarios batch = one merge unit. Order groups by dependency; tasks within a
group get `deps` on prior task ids only (same ledger, no cycles — the CLI
rejects violations).

Task ids are dumb keys `T001`, `T002`, … issued in order, lifetime-stable.
**If numbering would exceed T999 → STOP with an error: the requirement itself
is too big — split the REQUIREMENT (run /plan again per slice), not more tasks.**

---

## Step 3 — Detect verify commands (never invent)

- code tasks: detect the build config (package.json / pom.xml / build.gradle /
  go.mod / Cargo.toml / Makefile…) and take `verify[]` commands FROM it
  (e.g. `mvn -pl <module> test`). A command that does not come from a detected
  config must not be written.
- non-code tasks: `verify[]` = concrete checkable steps (what to look at, what
  must not appear).
- Detect the full-regression command the same way and backfill it into
  autoplan.md's `## Split Record` section as a top-anchored machine line:
  `Full-Verify: <cmd>` (the group merge gate parses this line).

---

## Step 4 — Write the ledger

Append one row per task, in dependency order (the write path validates the
whole ledger before each write — bad rows never land):
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts add <slug> <req> '{"id":"T001","task_name":"<what>","task_type":"<feature|change|refactor>","track":"code","group":"<group>","branch":null,"dt":"<YYYYMMDD-HHMMSS>","updated":"<YYYYMMDD-HHMMSS>","deps":[],"files":["<path>"],"verify":["<detected cmd>"],"why":"<reason + red line>","status":"todo","note":null}'`

Then validate the whole ledger (script, not by eye):
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts validate <slug> <req>` (exit 1 → fix before continuing).

Record the split in autoplan.md `## Split Record`: when, how many rows/groups,
validate passed.

---

## Step 5 — Re-split (mid-stream changes)

Rules, enforced by the CLI where a script can:
- `done` rows are never touched (history is history)
- in-flight rows (implement/review) finish or collect first — never orphan work
- cancelled rows: `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts set-status <slug> <req> <id> close "<why>"` —
  the CLI refuses while live rows still list it in `deps`; fix those first via
  `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts set-deps <slug> <req> <id> '["T00x"]'`
- new tasks continue the numbering — ids are never reused
- append one line to autoplan.md `## Split Record`: when / why / groups touched / rows closed

---

## Exit

Code-track groups → /scenarios per group (scenarios per task).
Non-code tasks skip scenarios → /implement directly.

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-log.ts <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
