---
name: review
description: |
  Diff-driven code review. Reads the git diff; in pipeline mode also the
  design's three sources (autoplan tasks + scenarios + codegraph). Mechanical
  findings are FIXED ON THE SPOT (auto-fix applied directly); no fix-task
  queue, no bounce loop. Writes its own review artifact.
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
  version: "1.0.0"
---

<!-- PREAMBLE (tier 3) -->
<!-- preamble:env -->
Resolve the project slug ONCE at entry: `slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")` and reuse it for every per-project store path (profile/timeline/learnings under projects/{slug}/).
Voice: lead with the point, concrete, no AI-vocab. Completion status: DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT.
Routing: pipeline DAG + gate order owned by lib/skill-routing.ts. On high-risk ambiguity, stop and ask (2-3 options).
Routing setup (first run, once per project): if the project root CLAUDE.md has no `## Skill routing` AND no marker file `~/.strictest-father/projects/{slug}/routing-declined` exists, offer (AskUserQuestion) to add the routing block — on accept append `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-routing-block.ts` output to ./CLAUDE.md (optionally git add+commit), on decline `touch` the marker. Skip silently if already present or declined.
Context recovery: on resume, read recent timeline + profile + design docs. AskUserQuestion = decision brief.
Project env: TypeScript + Bun (bun test). Search before building; on test failure, triage in-branch vs pre-existing before stopping.
<!-- /PREAMBLE -->

Review the diff in front of you and leave the tree better than you found it:
mechanical findings are fixed on the spot, judgment calls go to the user.
There is no fix-task queue and no bounce loop.

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-search.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

## Step 1 — Mode split (judged by the ledger) + gate
Check the ledger for a row in flight: `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-plan-tasks.ts get <slug> <id>`.
- Row exists → **pipeline mode**: run `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-phase-gate.ts review <slug> <id>`
  (exit 0 = implementing reached + implement artifact on disk, proceed; exit 1 = FAIL,
  prompt /implement; exit 2 = ledger/row unreadable).
- No row (or explicit standalone ask) → **standalone mode**: no gate, review the working
  diff on its own merits.

## Step 2 — Load by mode
- **Pipeline**: git diff (`lib/git-diff.ts`) + the row's three sources — implement work notes
  (`artifacts.implement`), scenarios (`artifacts.scenarios`, the acceptance standard), frozen
  design doc + autoplan artifact (intent and constraints). /codegraph for structure facts.
- **Standalone**: git diff + /codegraph only (degrade to Read/grep when unavailable).
The design doc is read-only in both modes.

## Step 3 — Judge (sub-agents may parallelize)
In pipeline mode read `track` from the ledger row; it gates the scenario line and dimension 3.
- **Scenario line (pipeline, track=code)**: does the implementation honor each scenario's
  Given/When/Then (BDD)? Plus stray-change check (diff outside the design's scope).
  For `track=non-code`: no scenarios — judge deliverable-vs-design coverage by reading
  (LLM-judged, not script-verified); keep the stray-change check.
- **Dimension line (both modes)**: 1 quality · 2 security (critical pass) · 3 test quality
  (code track only) · 4 ops & consistency · 5 (optional) codex adversarial (_Outside voice (optional)_: dual-voice challenge — a Claude subagent (Agent tool) AND codex via the unified adapter `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-codex-run.ts <mode>` (prompt on stdin; returns JSON {status, agent_text, has_p1, ...} — present agent_text verbatim, never invoke the codex CLI directly). You merge their judgments per-dimension (agree=CONFIRMED / differ=DISAGREE→ask user / status≠ok=single voice, do not halt). Each runs once; never auto-applied.;
  terminal phase → single voice).
When codex returns findings, the codex skill delivers a clean conclusion (never grep raw codex
text — decoupled). P1-grade findings (two models agree) elevate confidence. If codex
unavailable, note degradation; review continues single-voice, do not halt.

## Step 4 — Resolve findings on the spot
- Mechanical (behavior-preserving: naming, dead code, missed error path, doc drift) →
  **AUTO-FIX applied directly** in the working tree, recorded in the review artifact
  (file + before→after). Run the project's test command after fixing; a fix that breaks
  tests is reverted and downgraded to a finding.
- Behavior/intent-change → never auto-fix; ask the user (pipeline: backbone changes route
  to /plan supersede).
- Observation → record only.
No re-review round, no fix-task artifact: what is not fixed here is a finding the user sees.

## Step 5 — Wrap up
Write the review artifact `work/<designDocBase>-review.md` in pipeline mode (findings, applied
auto-fixes, verdict line approve/blocked) — standalone mode reports inline instead and skips
the ledger. Record provenance both modes when a slug exists:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-timeline-log.ts <slug> <review-audit json>`.
Pipeline, after the artifact is written:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-plan-tasks.ts set-artifact <slug> <id> review <reviewArtifactFilename>`
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-plan-tasks.ts set-status <slug> <id> reviewing`

Closes to: reflect (gate reads the ledger row: status + review artifact).

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-log.ts <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
