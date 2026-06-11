---
name: case-review
description: |
  Generate Gherkin scenarios from the reviewed design, then adversarially
  validate them (coverage / business fidelity / open challenge). Always BDD.
  The scenarios file IS the acceptance standard the rest of the pipeline reads.
  Dispatched by autoplan when code=true, or standalone.
  Use when asked to "write test scenarios", "case design", "BDD scenarios".
allowed-tools:
  - Bash
  - Read
  - Write
  - Edit
  - Agent
  - AskUserQuestion
triggers:
  - write test scenarios
  - case design
  - 用例设计 / 场景生成
preamble-tier: 2
metadata:
  sf-type: pipeline
  sf-module: case-review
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

Consume the reviewed design (frozen doc + autoplan review artifact), write Gherkin,
then challenge what you wrote. The scenarios ARE the acceptance criteria — there is
no separate numbered list to trace back to. BDD for code work (`track=code`);
**`track=non-code` has no scenarios phase**. Dispatched = dual-voice validation +
buckets; standalone = single voice, ask each.

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-search.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

## Iron contract — never write half-broken scenarios
Build scenarios, then validate structure with
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-scenario-validate.ts <scenariosFile>` (### split /
Given-When-Then; exit 0 = all valid, exit 1 = structural errors printed as JSON)
before committing the file. Fixes overwrite the target `### block` in place; never append a
corrected block leaving the wrong one.

## Step 1 — Gate (I1: no FAIL on existing scenarios)
Read the ledger row: `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-plan-tasks.ts get <slug> <id>`.
**If its `track` is `non-code`: explain that non-code work has no scenarios phase
(the implement deliverable is judged against the design directly) and exit gracefully — no
error, no write.** Otherwise run `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-phase-gate.ts case-review <slug> <id>`
(exit 0 = reviewed + autoplan artifact present, proceed; exit 1 = FAIL, show prompt;
exit 2 = ledger/row unreadable). Then branch on the row's `artifacts.scenarios`:
absent → GENERATE; present → VALIDATE/REFRESH (re-validate + re-gen only the
scenarios whose source requirement changed). These are skill modes, not gate verdicts.

## Step 2 — Generate (BDD)
Read the frozen design doc (`artifacts.design_doc`) + the autoplan review artifact
(`artifacts.autoplan`, the reviewed requirement list) and the design `type` from the doc's
YAML header. For `type=feature|change`, write behavior scenarios: `### title` +
Given/When/Then. For `type=change|refactor`, use /codegraph to explore the existing code
structure as context for scenarios (degrade to Read/grep when unavailable). For
`type=refactor`, write characterization/invariant scenarios that pin preserved behavior and
verification targets; do not invent new behavior.
Apply the bdd skill's rules. Name the file via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-artifact-name.ts case-scenarios <user> <branch> <datetime>`, write it under `scenarios/` in the project dir.
The design doc is frozen — the ledger pointer (Step 3 end) is the only link; never write the doc.

## Step 3 — Adversarial validation
Challenge the written scenarios (dual-voice dispatched / single standalone): ① coverage of
design-implied edges/error-paths ② business fidelity (does each Given/When/Then faithfully
express the requirement it covers) ④ open challenge. (Regression is tech-review's, not here.)
- Use-case-level finding (missing/wrong scenario) → fix in place (dispatched + unambiguous =
  bucket-A auto; else ask).
- Requirement-level finding (the design itself has a hole) → backbone → ask the user → the
  resolution lands in the autoplan review artifact (the doc stays frozen), then incrementally
  re-gen the affected scenarios. Bounded by the global ≤3-cycle cap.

After scenarios written, register and advance the ledger row:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-plan-tasks.ts set-artifact <slug> <id> scenarios <scenariosFilename>`
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-plan-tasks.ts set-status <slug> <id> scenarios-ready`

Closes to: implement (gate reads the ledger row: status + scenarios artifact).

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-log.ts <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
