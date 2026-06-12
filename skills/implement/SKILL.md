---
name: implement
description: |
  Implementation phase. Work the task ledger one task at a time: group = one
  branch, task = one commit tagged [req-Tnnn]. Code tasks are TDD against
  their scenarios/{Tnnn}.md; non-code tasks produce the deliverable directly.
  Commit gates are script-enforced: claiming needs a clean worktree.
  Use when asked to "implement", "build it", "write the code".
allowed-tools:
  - Bash
  - Read
  - Write
  - Edit
  - Agent
triggers:
  - implement
  - build it
  - 编码 / 实现
preamble-tier: 3
metadata:
  sf-type: pipeline
  sf-module: implement
  version: "2.0.0"
---

<!-- PREAMBLE (tier 3) -->
<!-- preamble:env -->
Resolve the project slug ONCE at entry: `slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")` and reuse it for every per-project store path (learnings + requirement folders under projects/{slug}/).
Voice: lead with the point, concrete, no AI-vocab.
Completion status: DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT.
Routing: pipeline DAG + gate order owned by lib/skill-routing.ts. On high-risk ambiguity, stop and ask (2-3 options).
Routing setup (first run, once per project): if the project root CLAUDE.md has no `## Skill routing` AND no marker file `~/.strictest-father/projects/{slug}/routing-declined` exists, offer (AskUserQuestion) to add the routing block — on accept append `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-routing-block.ts` output to ./CLAUDE.md (optionally git add+commit), on decline `touch` the marker. Skip silently if already present or declined.
Context recovery: on resume, run `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts status <slug>` for position, then read the requirement folder's artifact chain (design.md / autoplan.md / tasks.jsonl) for content. AskUserQuestion = decision brief.
Project env: TypeScript + Bun (bun test). Search before building.
On test failure, triage in-branch vs pre-existing before stopping.
<!-- /PREAMBLE -->

Implement task rows, one at a time; design.md is the map, the row is the work
order. Methodology follows the row `track`: **code → TDD** (RED→GREEN→REFACTOR)
against the task's scenario file; **non-code → no test cycle** — produce the
deliverable and note which design requirement each section satisfies (LLM-judged,
not script-verified). Progress needs no notes file: the ledger stamp + the
tagged commit ARE the progress record.

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-search.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

## Step 1 — Pick the group, open the branch

Pick the next group whose tasks are ready (deps satisfied; ask when several
qualify). Group = branch unit:
1. `git checkout -b <branch>` (e.g. `refactor-<group>`; later groups branch
   from the freshest main — main drift is digested by the latecomer).
2. Stamp the branch on every row of the group:
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts set-branch <slug> <req> <group> <branch>`

## Step 2 — Per task: gate → claim → build → commit

Loop tasks of the group in deps order. Per task `<id>`:

1. **Gate**: `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-phase-gate.ts implement <slug> <req> <id> [--code]`
   (exit 0 = PASS; exit 1 = FAIL, show the printed prompt — code track needs the
   scenarios stamp + scenarios/{Tnnn}.md on disk, non-code needs the autoplan
   verdict; exit 2 = ledger unreadable, fix that first).
2. **Claim**: `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts set-status <slug> <req> <id> implement`
   — the CLI refuses if the worktree is dirty (previous task's work must be
   committed first; two tasks' changes never blur together).
3. **Build**:
   - Read the row (task_name / files / verify / why — self-contained) +
     scenarios/{Tnnn}.md + design.md for constraints. /codegraph for existing
     structure on change/refactor rows (degrade to Read/grep).
   - `track=code`, feature/change: RED — translate the scenario's
     Given/When/Then into a failing test, then GREEN, then REFACTOR (tdd skill's rules).
   - `track=code`, refactor: passing baseline first; characterization tests
     must be green ON THE OLD CODE before restructuring; one small structural
     change per verify run.
   - `track=non-code`: write/revise the deliverable; map sections to design
     requirements in prose.
   - Stay inside the row's `files[]` — the merge gate diffs against the union.
   - Run the row's `verify[]` commands; all green before committing.
4. **Commit**: one commit, message prefixed `[<req>-<id>]` — this tag is the
   done-stamp's evidence later. Optional third gate: a commit-msg hook running
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-commit-gate.ts <slug> <req> "$1"`
   (tag valid + row claimed + staged ⊆ files[]; opt-in, not auto-installed).

Independent tasks (non-overlapping `files[]`) may go to parallel sub-agents —
but commits stay serialized per branch (one claim at a time per worktree).

## Step 3 — Hand the group to review

When every task of the group has its tagged commit and green verify:
→ /review per task (verdict files reviews/{Tnnn}.md; done stamps happen there).
After all rows of the group are done → the merge gate:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-merge-gate.ts <slug> <req> <group>`
(① group all done ② diff ⊆ files union ③ Full-Verify green) → merge the branch.

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-log.ts <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
