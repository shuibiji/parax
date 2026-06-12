---
name: review
description: |
  Per-task code review. One task = one reviews/{Tnnn}.md whose top-anchored
  `Verdict: APPROVE|BLOCKED` machine line is what the done gate parses.
  Reviews the task's tagged commit diff against its scenario file; mechanical
  findings are FIXED ON THE SPOT; BLOCKED re-reviews overwrite the same file.
  Use when asked to "review the code", "code review".
allowed-tools:
  - Bash
  - Read
  - Write
  - Edit
  - Agent
  - AskUserQuestion
triggers:
  - review the code
  - code review
  - 代码评审
preamble-tier: 3
metadata:
  sf-type: pipeline
  sf-module: review
  version: "2.0.0"
---

<!-- PREAMBLE (tier 3) -->
<!-- preamble:env -->
Resolve the project slug ONCE at entry: `slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")` and reuse it for every per-project store path (learnings + requirement folders under projects/{slug}/).
Voice: lead with the point, concrete, no AI-vocab. Completion status: DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT.
Routing: pipeline DAG + gate order owned by lib/skill-routing.ts. On high-risk ambiguity, stop and ask (2-3 options).
Routing setup (first run, once per project): if the project root CLAUDE.md has no `## Skill routing` AND no marker file `~/.strictest-father/projects/{slug}/routing-declined` exists, offer (AskUserQuestion) to add the routing block — on accept append `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-routing-block.ts` output to ./CLAUDE.md (optionally git add+commit), on decline `touch` the marker. Skip silently if already present or declined.
Context recovery: on resume, run `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts status <slug>` for position, then read the requirement folder's artifact chain (design.md / autoplan.md / tasks.jsonl) for content. AskUserQuestion = decision brief.
Project env: TypeScript + Bun (bun test). Search before building; on test failure, triage in-branch vs pre-existing before stopping.
<!-- /PREAMBLE -->

Review one task's work and stamp it with evidence. The diff under review is
small by construction (one task ≤ 5-10 files, one tagged commit) — problems
are caught in place, not by implicating the whole batch. Mechanical findings
are fixed on the spot; judgment calls go to the user. No fix-task queue, no
bounce loop.

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-search.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

## Step 1 — Mode split + gate

Pipeline mode reviews a task row: `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts get <slug> <req> <id>`.
- Row exists → run `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-phase-gate.ts review <slug> <req> <id>`
  (exit 0 = implement claimed, there is work to review; exit 1 = FAIL, prompt
  /implement; exit 2 = ledger unreadable).
- No row (or explicit standalone ask) → **standalone mode**: no gate, review
  the working diff on its own merits, report inline, write nothing.

## Step 2 — Load (pipeline)

- The task's commits: `git log --oneline --fixed-strings --grep="[<req>-<id>]"`
  and their combined diff — that is the review surface.
- The row itself (files / verify / why) + scenarios/{Tnnn}.md (the acceptance
  standard; non-code rows have none) + design.md for constraints (read-only).
- /codegraph for structure facts (degrade to Read/grep when unavailable).

## Step 3 — Judge

`track` comes from the row; it gates the scenario line and test-quality.
- **Scenario line (track=code)**: does the implementation honor each scenario
  block (or its Covered-by source) — Given/When/Then realized by a real test?
  Spot-check translation fidelity: scenario→test is the one link no script can
  verify, so READ the test against the scenario text. For refactor rows,
  confirm characterization tests were green on the OLD code first (git history
  shows the test commit preceding the restructure).
  For `track=non-code`: judge deliverable-vs-design coverage by reading.
- **Diff check (both)**: changed files ⊆ the row's `files[]`; row's `verify[]`
  re-run green. Stray changes are findings.
- **Dimension line**: 1 quality · 2 security (critical pass) · 3 test quality
  (code track) · 4 ops & consistency · 5 (optional) codex adversarial
  (_Outside voice (optional)_: dual-voice challenge — a Claude subagent (Agent tool) AND codex via the unified adapter `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-codex-run.ts <mode>` (prompt on stdin; returns JSON {status, agent_text, has_p1, ...} — present agent_text verbatim, never invoke the codex CLI directly). You merge their judgments per-dimension (agree=CONFIRMED / differ=DISAGREE→ask user / status≠ok=single voice, do not halt). Each runs once; never auto-applied.; terminal phase → single voice; unavailable → note
  degradation, continue single-voice).

## Step 4 — Resolve findings on the spot

- Mechanical (behavior-preserving: naming, dead code, missed error path, doc
  drift) → **AUTO-FIX applied directly**, recorded in the verdict file
  (file + before→after), amended into the task's commit (`git commit --amend`
  or a follow-up `[<req>-<id>]` commit). Re-run the row's verify; a fix that
  breaks it is reverted and downgraded to a finding.
- Behavior/intent-change → never auto-fix; ask the user (backbone changes
  route to /plan supersede).
- Observation → record only (a genuinely new work item goes to /split re-split,
  not into this file).

## Step 5 — Stamp the verdict (machine line, done gate's evidence)

Write `reviews/{Tnnn}.md` in the requirement folder:
- title `# Review: <Tnnn>`
- the machine line, top-anchored, exactly one: `Verdict: APPROVE` or `Verdict: BLOCKED`
  (the done gate parses it — only APPROVE lets done stamp)
- `Commits: <short-hashes>` (human convention — the done gate checks git log itself)
- `## Scenario Line` (per scenario: realized-by which test) · `## Diff Check` · `## Findings`

Then advance the row:
- APPROVE → `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts set-status <slug> <req> <id> review`
  then `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts set-status <slug> <req> <id> done`
  (the CLI verifies: APPROVE line + a `[<req>-<id>]` commit in git log + clean worktree).
- BLOCKED → leave status at review; fix via /implement, then re-review
  **overwrites this same file** (latest verdict is the only valid one) and the
  first round's blocker gets one line in the row's note:
  `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts set-status <slug> <req> <id> review "first round BLOCKED: <gist>, fixed"`

All rows of the group done → `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-merge-gate.ts <slug> <req> <group>` → merge.
All rows of the ledger done/close → the requirement is closed (the ledger IS the tombstone).

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-log.ts <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
