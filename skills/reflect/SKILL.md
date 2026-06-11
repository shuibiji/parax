---
name: reflect
description: |
  Post-delivery retrospective. Compare planned vs delivered across the
  initiative's artifact chain (frozen design doc → autoplan → scenarios →
  implement notes → review), capture durable learnings for future sessions.
  Per-initiative closer (not a periodic git report). Graceful-degrade by what
  artifacts exist. Use when asked to "retrospective", "reflect", "wrap up".
allowed-tools:
  - Bash
  - Read
  - Write
  - Edit
triggers:
  - retrospective
  - reflect
  - 复盘 / 收尾
preamble-tier: 2
metadata:
  sf-type: pipeline
  sf-module: reflect
  version: "1.0.0"
---

<!-- PREAMBLE (tier 2) -->
<!-- preamble:env -->
Resolve the project slug ONCE at entry: `slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")` and reuse it for every per-project store path (profile/timeline/learnings under projects/{slug}/).
Voice: lead with the point, concrete, no AI-vocab. Completion status: DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT.
Routing: pipeline DAG + gate order owned by lib/skill-routing.ts. On high-risk ambiguity, stop and ask (2-3 options).
Routing setup (first run, once per project): if the project root CLAUDE.md has no `## Skill routing` AND no marker file `~/.strictest-father/projects/{slug}/routing-declined` exists, offer (AskUserQuestion) to add the routing block — on accept append `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-routing-block.ts` output to ./CLAUDE.md (optionally git add+commit), on decline `touch` the marker. Skip silently if already present or declined.
Context recovery: on resume, read recent timeline + profile + design docs. AskUserQuestion = decision brief.
<!-- /PREAMBLE -->

Compare planned vs delivered and sink the real learnings. Closes the pipeline.
This is a per-initiative retro, not a periodic engineering report.

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-search.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

## Step 1 — Gate
Run `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-phase-gate.ts reflect <slug> <id> [--code]` (exit 0 = PASS;
exit 1 = FAIL, show prompt /review; exit 2 = ledger/row unreadable). Gate keys on the ledger
row: status ≥reviewing + review artifact on disk.

## Step 2 — Gather (graceful-skip by what exists; the ledger row is the artifact index)
Always read: the frozen design doc (`artifacts.design_doc`: problem/approaches/constraints)
+ the autoplan review artifact (`artifacts.autoplan`: resolutions + tasks).
Read-if-present-else-skip silently: scenarios / implement work notes / review artifact
(with any waived findings) / timeline review-audit.
non-code track → scenario artifacts absent → auto-skipped, no error.

## Step 3 — Compare (delivered depends on track)
- code: delivered = implement work notes + review artifact + test results → which scenarios
  met (tests pass?), scope drift, direction, premises in hindsight (did the challenged
  premises hold).
- non-code: delivered = the deliverable judged against the design → did the chosen approach
  hold, were premises validated, did scope drift (no "tests passed" axis).
Optionally surface waived blockers from the review artifact into What To Improve.

## Step 4 — Capture learnings (the cross-session write side)
Distill genuine, reusable learnings, append each via
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-log.ts <slug> <learningJson>` (validates
type/key/confidence; illegal → non-zero exit; dedup key+type latest). Skip "correct but generic"
filler. Both tracks produce learnings (non-code leans investigation/operational/architecture).

**Confidence calibration:** be honest, not generous. observed (verified in code)
→ 8-9; inferred (AI deduction, uncertain) → 4-5; user-stated (user told you
explicitly) → 10; cross-model (multiple models agree) → 8-9 when both verify.
Low-confidence inferred learnings still decay — that's intentional: weak
inferences that survive friction are worth keeping; stale ones self-clean.

**files[]:** always include the specific file path(s) this learning references
(relative to repo root). Required — enables staleness detection when those
files are later deleted, preventing dead but high-confidence learnings from
persisting forever.

## Step 5 — Write back
Write the retro artifact `retro/<designDocBase>-retro.md` (under the project dir; 4 fixed sections,
content adaptive): Planned vs Delivered / What Went Well / What To Improve / Learnings
Captured. The design doc stays frozen — the retro is its own artifact.
Then register it and stamp the pipeline terminal state:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-plan-tasks.ts set-artifact <slug> <id> retro <retroArtifactFilename>`
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-plan-tasks.ts set-status <slug> <id> done`

Closes the pipeline. learnings → next initiative's Prior-Learnings load.

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-log.ts <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
