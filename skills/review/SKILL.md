---
name: review
description: |
  Code review + traceability. Read Implementation Notes + git diff + scenarios;
  check quality, security, scenario compliance, SC/CN coverage. Reviews only,
  never edits code; blocking findings bounce back to implement as fix-tasks.
  Use when asked to "review the code", "code review".
allowed-tools:
  - Bash
  - Read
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

Review the implementation. Reviews only — never edits code. Blocking findings
become fix-tasks routed back to implement.

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/skills/learn/scripts/search.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

## Step 1 — Gate / entry split
Find a design doc. **No design doc or explicit audit request → audit mode**: read the latest `/health` report when present, inspect code, classify findings A/B/C, report-only in v1 — no design-doc write, no bounce, no reflect unlock. With a design doc → pipeline mode: needs header
`status` ≥ implemented via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-phase-gate.ts review <designDoc>`
(exit 0 = PASS, proceed; exit 1 = FAIL, prompt /implement; exit 2 = unreadable path; no header → FAIL).

## Step 2 — Load (consume 3 precisely)
`## Implementation Notes` + git diff (`lib/git-diff.ts`, degrade if absent) + scenarios. In audit mode, resolve slug (`sf-slug.ts`) and read the newest `health-report-*.json` under `~/.strictest-father/projects/<slug>/` (pick by mtime; the filename pid is the producer's, not this process's), then read relevant code (use /codegraph for structure facts when available; degrade to Read/grep when unavailable); if a design doc/scenarios can be found, use them as intent sources before judging code.

## Step 3 — Judge on two lines (sub-agents may parallelize)
Read `track` from the header first; it gates Line A and dimension 3 below.
- **Line A (by scenario/SC)**: for `track=code`, traceability via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-trace-coverage.ts <designDoc> <scenariosFile>` → JSON `{covered,uncovered}` (every SC/CN covered?);
  scenario compliance (impl meets each Given/When/Then? — BDD); stray-change check. For `track=non-code`, there are no tests/scenarios: skip trace-coverage and scenario-compliance; instead judge SC coverage by reading (each SC ↔ a deliverable section), LLM-judged not script-verified; keep the stray-change check.
- **Line B (by dimension)**: 1 quality · 2 security (critical pass) · 3 test quality (`track=code` only; skip for non-code) ·
  4 ops & consistency · 5 (optional) codex adversarial (_Outside voice (optional)_: dual-voice challenge — a Claude subagent (Agent tool) AND codex via the unified adapter `bun ${CLAUDE_PLUGIN_ROOT}/skills/codex/scripts/run.ts <mode>` (prompt on stdin; returns JSON {status, agent_text, has_p1, ...} — present agent_text verbatim, never invoke the codex CLI directly). You merge their judgments per-dimension (agree=CONFIRMED / differ=DISAGREE→ask user / status≠ok=single voice, do not halt). Each runs once; never auto-applied.; terminal phase → single voice).
When codex returns findings, the codex skill delivers a clean conclusion (never grep raw codex text — decoupled). P1-grade findings (two models agree) elevate Concern confidence. If codex unavailable, note degradation; review continues single-voice, do not halt.
  In audit mode, classify each finding: A mechanical-fix (behavior-preserving), B intent-change (route to /plan), or C observation (report only). If unsure, do not classify as A.

## Step 4 — Grade findings (reviews only, never edits code)
- A mechanical-fix in pipeline mode → emit a review-fix task into `implement-tasks` (phase="review-fix", `source_finding`, `behavior_change=false`, `files[]`, `verify[]`); validate the task object with `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-review-fix-validate.ts <taskJson>` (exit 0 = valid, exit 1 = print errors and fix before emitting) → bounce to implement → re-review. Review itself still never edits code.
- Blocking intent-change (critical/high) → do not auto-fix; route to /plan or ask the user to change SC/scope.
- Other blocking (critical/high) → emit a fix-task into `implement-tasks` (phase="review-fix",
  `source_finding`, still traces SC/scenario) → bounce to implement (TDD regression) → re-review.
  Re-review scope: **Line A recomputed FULL** (global invariant); Line B only the changed range.
- Non-blocking → record/defer.
Bounce loop bounded (≤3): clear → approve; at cap with blockers → user picks A waive / B
re-authorize one round / C change SC (backbone → back to autoplan).

## Step 5 — Wrap up
- Still-blocking → do NOT write `## Code Review`; write fix-tasks + timeline review-audit →
  reflect gate stays shut.
- Approved → write `## Code Review` (+ timeline review-audit). `## Code Review` = "reviewed AND
      + stamp header: `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-header-set.ts status <designDoc> review-passed` + `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-header-set.ts verdicts <designDoc> '{"review":"passed"}'`.
  approved", not merely "reviewed".
- Both branches record provenance:
  `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-timeline-log.ts <slug> <review-audit json>`.

Closes to: reflect (gate reads Code Review).

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/skills/learn/scripts/log.ts <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
