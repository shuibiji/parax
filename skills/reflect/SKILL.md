---
name: reflect
description: |
  Post-delivery retrospective. Compare planned vs delivered across the design
  doc's lifecycle, capture durable learnings for future sessions. Per-initiative
  closer (not a periodic git report). Graceful-degrade by what sections exist.
  Use when asked to "retrospective", "reflect", "wrap up the initiative".
allowed-tools:
  - Bash
  - Read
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

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/skills/learn/scripts/search.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

## Step 1 — Conditional gate (FAIL prompts via SC-14)
Run `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-phase-gate.ts reflect <designDoc> [--code]` (exit 0 = PASS;
exit 1 = FAIL, show prompt; exit 2 = unreadable path). Gate keys on header `status`:
code=true needs ≥review-passed; code=false needs ≥reviewed. No header → FAIL.

## Step 2 — Gather (graceful-skip by what exists; gstack-retro pattern)
Always read: Problem / Approaches / SC-CN / Approach Assessment.
Read-if-present-else-skip silently: Technical Assessment / Decision Audit Trail /
Implementation Notes / Code Review (with any A-waivers) / timeline review-audit.
code=false → code-only sections are absent → auto-skipped, no error.

## Step 3 — Compare (delivered depends on code)
- code=true: delivered = Implementation Notes + Code Review + test results → which SC met
  (tests pass?), scope drift, direction, premises in hindsight (did the challenged premises hold).
- code=false: delivered = `## Approach Assessment` → did the chosen approach hold, were premises
  validated, did scope drift (no "tests passed" axis).
Optionally surface A-waived blockers from Code Review into What To Improve.

## Step 4 — Capture learnings (the cross-session write side)
Distill genuine, reusable learnings, append each via
`bun ${CLAUDE_PLUGIN_ROOT}/skills/learn/scripts/log.ts <slug> <learningJson>` (validates
type/key/confidence; illegal → non-zero exit; dedup key+type latest). Skip "correct but generic"
filler. Both code paths produce learnings (non-code leans investigation/operational/architecture).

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
`## Retrospective` (4 fixed sections, content adaptive): Planned vs Delivered / What Went Well /
What To Improve / Learnings Captured. Append learnings.jsonl.
Then stamp the pipeline terminal state (both code paths):
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-header-set.ts status <designDoc> done`.

Closes the pipeline. learnings → next initiative's Prior-Learnings load.

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/skills/learn/scripts/log.ts <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
