---
name: autoplan
description: |
  Review orchestrator, second pipeline phase. Reads the frozen design.md in
  the requirement folder, dispatches sub-reviews (plan-review always;
  tech-review when code), composes ONE autoplan.md whose top-anchored
  `Verdict:` machine line is the split gate. Pure review — it splits nothing
  and writes no ledger; /split owns the ledger.
  Use when asked to "review the plan", "autoplan", before splitting.
allowed-tools:
  - Bash
  - Read
  - Write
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

Review the frozen design and produce a machine-parsable verdict. The design
doc is generated upstream and frozen — autoplan reads it as truth, never
rewrites it; every resolution lands in autoplan.md, which downstream reads ON
TOP of the doc. No splitting here, no ledger writes — the verdict line is
what /split's gate consumes.

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-search.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

## Step 1 — Intake + product-type

The requirement folder is the unit of work: `~/.strictest-father/projects/<slug>/<req>/`.
Read `design.md` (none → stop, prompt `/plan`). The doc is a frozen snapshot:
source of truth, never write it.
Run `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-code-detect.ts <req-dir>/design.md` → JSON
`{code,codeHits,writingHits}` (keyword signal; only adjudicate ambiguity by judgment).
- `code=true`: dispatch tech-review as well.
- `code=false`: plan-review only.
`code` only decides what is dispatched here; the per-task track ruling happens
at /split (row-level), not here.

## Step 2 — Dispatch sub-reviews, serially

For plan-review (always) and tech-review (code=true):
- Each sub-review ALWAYS writes its own file first — `plan-review.md` /
  `tech-review.md` in the requirement folder (one pipeline for standalone and
  dispatched runs). If a fresh file already exists on disk (standalone run
  earlier), reuse it — never dispatch the same review twice.
- **Dual voices**: a Claude subagent (Agent tool, independent, no upstream context) AND
  codex via the unified adapter `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-codex-run.ts review`
  (prompt on stdin; returns JSON {status, agent_text, has_p1, ...} — never invoke the codex CLI directly),
  each apply the review's rubric → you merge per-dimension
  (agree=CONFIRMED / differ=DISAGREE / status≠ok=single-voice degrade). **Each model reviews once.
  DISAGREE never triggers another round — it is classified once and handed to the user.**
- Bucket each finding:
  - touches the scope/approach backbone? → ask the user mid-flow → record the
    resolution in autoplan.md, else record a concern.
  - else unambiguous → record the adjustment (before→after for veto) in autoplan.md.
  - else reasonable-people-differ → taste: hold with a recommendation for the final gate.
- User-Challenge (both voices say the user's direction should change) → ask mid-flow.

## Step 3 — Compose autoplan.md (the verdict artifact)

Write `autoplan.md` in the requirement folder. Downstream reads ONLY this file
(the two sub-review files are archives for audit, not fallback data sources).
Required structure:
- header line `Inputs: plan-review.md + tech-review.md | <date>`
- the machine line, top-anchored, exactly one:
  `Verdict: PASS` | `Verdict: PASS_WITH_CONCERNS` | `Verdict: FAIL`
  (the /split gate parses this line — prose never substitutes for it)
- `## Premise Gate` — the design's Premises challenged/confirmed count
- `## Concerns` — merged findings with severity + resolutions
- `## Split Record` — leave the heading in place; /split backfills the
  `Full-Verify: <cmd>` machine line and its split/re-split records here. Optionally
  include a Split Draft (advice — the authority to cut tasks lives at /split).

## Step 4 — Final approval gate

Present to the user: (a) taste decisions with recommendations; (b) the
adjustment list for per-row veto. User may accept / override / re-run affected
sub-reviews (one global cap of 3 cycles; at the cap with blockers left, hand to user).

After the user approves, finalize the Verdict line to the agreed value.
- PASS / PASS_WITH_CONCERNS → exit: "Run /split to give birth to the task ledger."
- FAIL → exit: back to /plan (supersede if the direction itself fell).

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-log.ts <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
