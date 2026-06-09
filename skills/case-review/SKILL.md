---
name: case-review
description: |
  Generate Gherkin scenarios from the reviewed Success Criteria, then adversarially
  validate them (coverage / business fidelity / open challenge). Always BDD. Renamed
  from case. Dispatched by autoplan when code=true, or standalone.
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

Consume the already-reviewed SCs, write Gherkin, then challenge what you wrote.
BDD for code work (`track=code`); **`track=non-code` has no scenarios phase** — the plan
SCs stand as the acceptance criteria. Dispatched = dual-voice validation + buckets; standalone = single voice, ask each.

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/skills/learn/scripts/search.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

## Iron contract — never write half-broken scenarios
Build scenarios, then validate structure with
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-scenario-validate.ts <scenariosFile>` (### split /
Given-When-Then / Traces row; exit 0 = all valid, exit 1 = structural errors printed as JSON)
before committing the file. Fixes overwrite the target `### block` in place; never append a
corrected block leaving the wrong one.

## Step 1 — Gate (I1: no FAIL on existing scenarios)
First read `track` from the YAML header. **If `track=non-code`: explain that non-code work has
no scenarios phase (plan SCs are the acceptance criteria) and exit gracefully — no error, no
write.** Otherwise run `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-phase-gate.ts case-review <designDoc>` (exit 0 = reviewed
doc present, proceed; exit 1 = FAIL, show prompt; exit 2 = unreadable path). Then branch on
`## Scenarios`: absent → GENERATE; present → VALIDATE/REFRESH (re-validate + re-gen only the
scenarios whose SC changed, found via Traces). These are skill modes, not gate verdicts.

## Step 2 — Generate (BDD)
Read each SC-N and the design `type` from the YAML header. For `type=new|change`, write behavior scenarios: `### title` + Given/When/Then + Traces row `| Traces | SC-1 | CN-1 |`. For `type=change|refactor`, use /codegraph to explore the existing code structure as context for scenarios (degrade to Read/grep when unavailable). For `type=refactor`, write characterization/invariant scenarios that pin preserved behavior and verification targets; do not invent new behavior.
Apply the bdd skill's rules. Name the file via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-artifact-name.ts scenarios <datetime> <pid> <user> <branch>`, write `*-scenarios.md`
+ a `## Scenarios` pointer in the design doc.

## Step 3 — Adversarial validation
Challenge the written scenarios (dual-voice dispatched / single standalone): ① coverage of
SC-implied edges/error-paths ② business fidelity (does each Given/When/Then faithfully express
its SC) ④ open challenge. (Regression is tech-review's, not here.)
- Use-case-level finding (missing/wrong scenario) → fix in place (dispatched + unambiguous =
  bucket-A auto; else ask).
- SC-level finding (the SC itself has a hole) → backbone → ask the user → on approval change SC
  then incrementally re-gen that SC's scenarios. Bounded by the global ≤3-cycle cap.

After scenarios written, stamp header: `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-header-set.ts status <designDoc> scenarios-ready` + `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-header-set.ts artifacts <designDoc> '{"scenarios":"<scenariosFile>"}'`.

Closes to: implement (gate reads scenarios).

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-log.ts log <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
