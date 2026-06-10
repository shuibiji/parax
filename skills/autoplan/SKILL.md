---
name: autoplan
description: |
  Review orchestrator. Reads a verified design doc, dispatches sub-reviews
  (plan-review always; tech-review + case-review only when code), each with
  dual-voice adversarial challenge, then composes findings + implementation tasks.
  The gate that turns "planned" into "reviewed, ready to build".
  Use when asked to "review the plan", "autoplan", before building.
allowed-tools:
  - Bash
  - Read
  - Edit
  - Agent
  - AskUserQuestion
triggers:
  - review the plan
  - autoplan
  - 计划评审
preamble-tier: 3
metadata:
  sf-type: pipeline
  sf-module: autoplan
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

Orchestrate review of a design doc and emit implementation tasks. Dispatches
sub-reviews; never reviews in parallel; the user decides on every taste call.

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/skills/learn/scripts/search.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

## Step 1 — Intake + product-type (D0)
Find the latest design doc by listing `~/.strictest-father/projects/<slug>/*-design-docs-*.md` (none → stop, prompt `/plan`).
Run `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-code-detect.ts <designDoc>` → JSON `{code,codeHits,writingHits}` (keyword signal; only adjudicate ambiguity by judgment).
- `code=true`: dispatch tech-review + case-review; implement/review unlock downstream.
- `code=false`: skip tech-review/case-review/implement/review; may go straight to reflect.
`code` only decides what is dispatched. plan-review runs full either way.
Reconcile the header `track` with this signal: if unset or disagreeing with the adjudicated result, stamp it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-header-set.ts track <designDoc> <code|non-code>` so downstream gates read one authority.

## Step 2 — Dispatch sub-reviews, serially (D1; I6: resolve each one's buckets before the next)
For plan-review (always) and tech-review (code=true):
- **Dual voices**: a Claude subagent (Agent tool, independent, no upstream context) AND
  codex via the unified adapter `bun ${CLAUDE_PLUGIN_ROOT}/skills/codex/scripts/run.ts review`
  (prompt on stdin; returns JSON {status, agent_text, has_p1, ...} — never invoke the codex CLI directly),
  each apply the review's rubric → you merge per-dimension
  (agree=CONFIRMED / differ=DISAGREE / status≠ok=single-voice degrade). **Each model reviews once.
  DISAGREE never triggers another round — it is classified once and handed to the user.**
- Bucket each finding:
  - touches the SC/CN/scope backbone (LLM judgment on the finding, not a tool call)? → bucket B: ask the user
    mid-flow → on approval rewrite the section in place, else record a concern.
  - else unambiguous → bucket A: auto-rewrite in place + append a `## Decision Audit Trail`
    row (before→after for veto).
  - else reasonable-people-differ → taste: hold with a recommendation for the final gate.
- User-Challenge (both voices say the user's direction should change) → ask mid-flow.
tech-review emits JSONL tasks (SC-8 schema; aggregated by `sf-tasks-aggregate`) only after its buckets are resolved.

## Step 3 — Wrap up (D2)
Write `## Reviewer Concerns`; aggregate the per-phase task files via
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks-aggregate.ts <tasks-*-{pid}.jsonl ...>` → JSON array
(dedup by id), saved as `implement-tasks-{datetime}.jsonl` (the file implement Step 2 reads).
Append a review-audit record via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-timeline-log.ts <slug> <review-audit json>` (G plan; no `## Review Audit Trail` section).
SC/CN/scope are now user-finalized.
Stamp `status: reviewed` **now** (the approach is reviewed; case-review's gate in Step 4 requires it):
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-header-set.ts status <designDoc> reviewed`.

## Step 4 — Dispatch case-review (D3; code=true only)
With Approach Assessment landed, dispatch case-review (generate + adversarial validation).
If `## Scenarios` already exists → it enters VALIDATE/REFRESH mode (not skipped).

## Step 5 — Final approval gate (D4)
Present to the user: (a) taste decisions with recommendations; (b) the Decision Audit Trail
(bucket-A auto-changes) for per-row veto (revert from the before-text). User may accept /
override / re-run affected phases. Changing backbone here re-runs case-review. All re-runs
share one global cap of 3 cycles (`routing.ts`); at the cap with blockers left, hand to user.

After the user approves, stamp the plan verdict (provenance; status:reviewed was already set in Step 3):
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-header-set.ts verdicts <designDoc> '{"plan":"accepted"}'`.
Closes to: implement (gate reads header + scenarios).

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/skills/learn/scripts/log.ts <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
