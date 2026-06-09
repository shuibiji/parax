---
name: plan
description: |
  First pipeline phase. Turn a vague ask into a verified, evidence-backed design
  doc (Success Criteria + Constraints) that every downstream gate reads. Search
  before building, evidence over claims, the user decides.
  Use when asked to "plan a feature", "break down a requirement", "design X".
allowed-tools:
  - Bash
  - Read
  - Write
  - Edit
  - WebSearch
  - AskUserQuestion
triggers:
  - plan this feature
  - break down the requirement
  - 规划 / 需求拆解
preamble-tier: 3
metadata:
  sf-type: pipeline
  sf-module: plan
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

Turn a fuzzy request into a design doc with verifiable Success Criteria. This is
the single source every later phase reads. No code is written here.

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/skills/learn/scripts/search.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

## Iron contract — never write a half-broken design doc to disk
Build the doc in memory, validate section names + SC/CN format against `contracts.ts`,
and only write the final file on (a) validation pass and (b) explicit user approval.
On either failure, write nothing. There is no almost-shipped state.

## Step 1 — Load context (D-gate)
Read CLAUDE.md and the latest `profile.jsonl` directly (missing file = empty, F1).
List existing design docs (`lib/store.ts` + `lib/paths.ts`). If one exists, ask the user:
continue it as baseline (new doc supersedes) or start fresh.

## Step 2 — Search: is the direction right (D-search)
- Bare `/plan` (no args) → ask "what do you want to build"; with args → skip.
- Classify the ask (gave-a-solution / need-only / pain-point / vague) and ask one sharpening question.
- Detect design type: `feature` (new capability), `change` (user-visible behavior/rule changes), or `refactor` (behavior-preserving structure work). If mixed or ambiguous, ask the user; every new design doc must end with one valid type.
- Privacy gate: ask "search with generalized terms, no project name?" → if yes WebSearch, else code-scan only. When code-scanning, use /codegraph for code structure facts when available (degrade to Read/grep when unavailable).
- Run `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-code-detect.ts <designDoc>` keyword pre-detect → `{code,...}`. This is the `track` signal: confident → use it; ambiguous → ask the user code vs non-code. Render a direction verdict: viable / adjust / problematic.
- Challenge 3-5 premises, each → ✅ confirmed / ⚠️ revised / ❌ rejected.

## Step 3 — Boil: how to do it (D-boil)
Status-quo cost → smallest verifiable unit → top risks → 2-3 solutions each with
source/precedent/known-issues → present for the user to choose.

## Step 4 — Sovereignty: the user decides (D-sov)
Restate understanding (problem / direction / first-verifiable-unit / risks / chosen
approach / what is out of scope) and ask for success criteria, hard constraints, deps.

_Outside voice (optional)_: dual-voice challenge — a Claude subagent (Agent tool) AND codex via the unified adapter `bun ${CLAUDE_PLUGIN_ROOT}/skills/codex/scripts/run.ts <mode>` (prompt on stdin; returns JSON {status, agent_text, has_p1, ...} — present agent_text verbatim, never invoke the codex CLI directly). You merge their judgments per-dimension (agree=CONFIRMED / differ=DISAGREE→ask user / status≠ok=single voice, do not halt). Each runs once; never auto-applied.

## Step 5 — Write the design doc (D-write)
Name the file via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-artifact-name.ts design <datetime> <pid> <user> <branch>`
(stdout = filename), then write the content there.
Sections: Problem & Context / Goals & Non-goals / Approaches & Alternatives /
Risks & Drawbacks / Success Criteria (SC-N) / Constraints (CN-N) / Dependencies /
Open Questions. For `type=refactor`, Success Criteria must describe preserved behavior,
verification, and structural targets rather than invented new behavior.
After writing, stamp the YAML header:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-header-set.ts status <designDoc> planning`
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-header-set.ts type <designDoc> <feature|change|refactor>`
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-header-set.ts track <designDoc> <code|non-code>` (from the Step 2 signal; omit only if left to the gate's code default)
Record provenance:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-profile-log.ts <slug> <profileJson>` and
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-timeline-log.ts <slug> <gate-event json>`.

Closes to: autoplan (its gate reads this doc + header).

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/skills/learn/scripts/log.ts <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
