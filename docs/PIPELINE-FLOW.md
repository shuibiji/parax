# Pipeline Flow — single source of truth

How each skill flows: entry, gate, branches, exception handling, the bin command / engine each
step calls, the artifact each step produces / appends / updates, and how artifacts are named.
Derived from `skills/*/SKILL.md.tmpl` + `src/bin/*` + `src/gates.ts` + `src/contracts.ts`.

> Verify against reality with: `bun test` (142), `bunx tsc --noEmit`, and the dead-command sweep
> (every `src/bin/sf-*` must have a skill caller).

---

## Artifact naming (the contracts)

**`.md` artifacts** — `src/bin/sf-name.ts <type> <datetime> <pid> <user> <branch>` → stdout
filename `{datetime}-{pid}-{user}-{branch}-{type}.md` (via `contracts.buildArtifactName`):
- `type=design`   → `{dt}-{pid}-{user}-{branch}-design.md`     (plan writes)
- `type=scenarios`→ `{dt}-{pid}-{user}-{branch}-scenarios.md`  (case-review writes)
- illegal type / empty datetime → RangeError → non-zero exit.

**JSONL stores** (fixed semantic names, under `~/.strictest-father/projects/{slug}/`):
- `profile.jsonl`              — plan appends (one record per session)
- `timeline.jsonl`            — gate-event | review-audit (plan/autoplan/review append)
- `learnings.jsonl`            — reflect logs; learn reads/maintains
- `tasks-tech-review-{pid}.jsonl` — tech-review emits
- `tasks-aggregated-{pid}.jsonl`  — autoplan aggregates (implement reads)

**Design-doc sections** (`## ` headers; the producer/consumer contract):
| Section | Producer | Consumed by (gate) |
|---|---|---|
| `## Approach Assessment` | plan-review | case-review / implement / reflect(noncode) gates |
| `## Scenarios` (pointer) | case-review | implement gate (code) |
| `## Technical Assessment` + `## Test Plan` | tech-review | (advisory) |
| `## Reviewer Concerns` + `## Decision Audit Trail` | autoplan | (user veto) |
| `## Implementation Notes` | implement | review gate |
| `## Code Review` | review (only on approval) | reflect(code) gate |
| `## Retrospective` | reflect | (terminal) |

**Exit-code contract (uniform):** 0 = PASS/proceed · 1 = gate FAIL (prompt printed) · 2 = unreadable path.

---

## Pipeline diagram (producer → consumer)

```
/plan
  │ writes: {dt}-{pid}-{user}-{branch}-design.md  (sf-name design)
  │ appends: profile.jsonl (sf-profile-append) + timeline.jsonl gate-event (sf-timeline-append)
  ▼
/autoplan ──── sf-detect <doc> → {code,...}
  │ dispatch (serial, dual-voice):
  │   ├─ plan-review (always) ─ writes ## Approach Assessment ; sf-premises (total=0→exit1)
  │   ├─ tech-review (code)   ─ writes ## Technical Assessment + ## Test Plan
  │   │                          emits tasks-tech-review-{pid}.jsonl ; sf-diff-scope <base>
  │   └─ case-review (code, D3)─ (see below)
  │ writes ## Reviewer Concerns (+ ## Decision Audit Trail)
  │ sf-tasks-aggregate tasks-*-{pid}.jsonl → tasks-aggregated-{pid}.jsonl
  │ appends timeline.jsonl review-audit (sf-timeline-append)
  │           ┌─ code=false ──────────────► /reflect (noncode gate: ## Approach Assessment)
  ▼           │
/case-review (code only) ──── sf-gate case-review <doc>  (0/1/2)
  │ branch on ## Scenarios: absent→GENERATE | present→VALIDATE-REFRESH
  │ writes {dt}-{pid}-{user}-{branch}-scenarios.md  (sf-name scenarios)
  │ + ## Scenarios pointer in design doc
  │ validates: sf-scenario-validate <scenariosFile>  (0 ok / 1 errors)
  ▼
/implement ──── sf-gate implement <doc> [--code]  (0/1/2)
  │ reads: design doc + tasks-aggregated-{pid}.jsonl + scenarios + tdd rules
  │ loop per task: RED→GREEN→REFACTOR ; writes code+tests into git repo
  │ updates ## Implementation Notes (per task row, resumable)
  ▼
/review ──── sf-gate review <doc>  (0/1/2)   [no doc → cold mode, report-only]
  │ Line A: sf-coverage <doc> <scenariosFile> → {covered,uncovered}
  │ Line B: quality/security/test/ops (+ optional codex outside-voice)
  │ blocking → fix-task into tasks-aggregated (phase=review-fix) → BOUNCE to implement (≤3) → re-review
  │ approved → writes ## Code Review ; appends timeline review-audit
  ▼
/reflect ──── sf-gate reflect <doc> [--code]  (0/1/2)
  │ compare planned vs delivered ; sf-learn log <slug> <json> (per learning)
  │ writes ## Retrospective ; appends learnings.jsonl
  ▼
(learnings → next initiative's Prior-Learnings load)

/learn (not a pipeline phase): sf-learn <search|stats|export|prune|log> <slug> [arg]
Backward edges (bounded ≤3, LLM-instructed not engine-counted):
  review → implement (review-fix) ; review → autoplan (option C: change SC/scope) ; autoplan re-run
```

---

## Per-skill flow detail

### plan (preamble-tier 3)
- **Entry/trigger:** "plan a feature" / "break down requirement" / bare `/plan`.
- **Iron contract:** build doc in memory, validate section names + SC/CN format (`contracts.ts`),
  write only on (a) validation pass + (b) user approval; else write nothing.
- **Steps:**
  1. Load context — read CLAUDE.md + latest `profile.jsonl` (read direct; missing=empty F1); list design docs (`store.ts`/`paths.ts`); existing → ask continue/fresh. **Branch:** continue-as-baseline vs start-fresh.
  2. Search — bare `/plan`→ask; classify ask; **privacy gate** (generalized search yes/no); `sf-detect <doc>`; direction verdict (viable/adjust/problematic); challenge 3-5 premises.
  3. Boil — status-quo cost → smallest unit → risks → 2-3 solutions.
  4. Sovereignty — restate; ask SC / constraints / deps. `{{OUTSIDE_VOICE}}`.
  5. Write — `sf-name design …` → filename; write sections; `sf-profile-append` + `sf-timeline-append` gate-event.
- **Exceptions:** validation fail or user reject → write nothing. missing profile → empty.
- **Produces:** design `.md` (new). **Appends:** profile.jsonl, timeline.jsonl. **Closure:** → autoplan.

### autoplan (tier 3) — orchestrator
- **Entry:** "review the plan" / "autoplan".
- **Step 1:** find latest doc (`store.ts`; none → stop, prompt /plan); `sf-detect <doc>`. **Branch:** code=true → dispatch tech-review+case-review; code=false → skip them, may go to reflect. plan-review always.
- **Step 2:** dispatch serially; each = dual voices (Claude subagent + codex; `outside-voice.ts`; codex down → single-voice degrade). **Bucket each finding:** backbone(SC/CN/scope, `traceability.ts`)→B ask user; unambiguous→A auto-rewrite + `## Decision Audit Trail` row; reasonable-differ→taste hold.
- **Step 3:** write `## Reviewer Concerns`; `sf-tasks-aggregate … → tasks-aggregated-{pid}.jsonl`; `sf-timeline-append` review-audit.
- **Step 4 (code):** dispatch case-review. **Step 5:** final gate — taste + Decision Audit Trail per-row veto; re-runs share **global cap 3** (`routing.ts`).
- **Exceptions:** codex down → single voice (no halt). DISAGREE → classify once → user (never another round).
- **Produces:** `## Reviewer Concerns`, `## Decision Audit Trail`. **Appends:** timeline review-audit, tasks-aggregated. **Closure:** → implement (or reflect if noncode).

### plan-review (tier 2)
- **Entry:** dispatched by autoplan (dual-voice) or standalone (single voice, ask each, never auto-edit).
- **Gate:** need a design doc. **Step 2:** ask scope full/incremental.
- **Step 3 checklist (each → Concern or pass):** D0 leverage / D0-bis approach / D1 error-paths / D2 edges / **D3 premises via `sf-premises <doc>` (total=0→exit1 hard stop)** / D4 scope / D5 consistency / D5-bis direction / D6 ordering.
- **Step 4:** write `## Approach Assessment`; standalone+backbone edited → stamp downstream "stale", don't auto-re-run.
- **Produces:** `## Approach Assessment`. **Closure:** return Concerns to autoplan.

### tech-review (tier 3) — code only
- **Entry:** dispatched (code=true) or standalone.
- **Gate:** need doc; sub-type via `sf-diff-scope <base>` → DiffScope JSON (deterministic, not LLM).
- **Step 2:** S1 architecture / S2 quality / S3 security / **S4 test (regression MANDATORY if changed behavior uncovered, no override)** / S5 perf. Confidence 1-10 + pre-emit gate.
- **Step 3:** resolve buckets → write `## Technical Assessment` + `## Test Plan`; emit `tasks-tech-review-{pid}.jsonl`; return to autoplan.
- **Produces:** `## Technical Assessment`, `## Test Plan`, tasks-tech-review jsonl.

### case-review (tier 2) — code only, always BDD
- **Entry:** "write test scenarios" / dispatched.
- **Iron contract:** build → `sf-scenario-validate <file>` (0 ok / 1 errors) before commit; fixes overwrite the target `### block` in place.
- **Gate:** `sf-gate case-review <doc>` (0/1/2). **Branch on `## Scenarios`:** absent→GENERATE | present→VALIDATE-REFRESH (only SCs whose Traces changed).
- **Step 2:** per SC-N write `### title`+G/W/T+Traces (bdd rules); `sf-name scenarios …` → file; `## Scenarios` pointer in doc.
- **Step 3 adversarial:** ① coverage ② business fidelity ④ open challenge. use-case finding→fix in place; SC-level→ask user→change SC→re-gen (≤3).
- **Produces:** scenarios `.md` + `## Scenarios` pointer. **Closure:** → implement.

### implement (tier 3) — always TDD
- **Gate:** `sf-gate implement <doc> [--code]` (0 proceed / 1 FAIL prompt / 2 unreadable). Needs `## Approach Assessment` + (code) `## Scenarios`. No cold mode.
- **Step 2:** load design + `tasks-aggregated` + scenarios + tdd rules; git presence (`git.ts`, degrade if absent).
- **Step 3 loop per task:** pair task↔SC↔scenario → RED (scenario→failing test; review-fix→regression) → GREEN → REFACTOR → update `## Implementation Notes` per row (resumable). Independent tasks (`diff-scope`/`tasks`) → parallel sub-agents.
- **Step 4:** code+tests into git; `## Implementation Notes`; touch only that section, never SC/CN (frozen).
- **Produces:** code+tests (git repo) + `## Implementation Notes`. **Closure:** → review.

### review (tier 3)
- **Step 1 entry split:** no doc → **cold mode** (Line B on diff only, report-only, no write/bounce/unlock, timeline mode=cold). With doc → pipeline mode: `sf-gate review <doc>` needs `## Implementation Notes`.
- **Step 2:** load `## Implementation Notes` + git diff (`git.ts` degrade) + scenarios.
- **Step 3:** Line A `sf-coverage <doc> <scenariosFile>` → {covered,uncovered} + scenario compliance + stray-change; Line B quality/security/test/ops (+ optional codex `{{OUTSIDE_VOICE}}`).
- **Step 4:** blocking → fix-task into tasks-aggregated (phase=review-fix, source_finding) → **bounce to implement (≤3)** → re-review (Line A FULL recompute, Line B changed range). At cap: user A waive / B re-auth one round / C change SC (→autoplan).
- **Step 5:** still-blocking → no `## Code Review`, write fix-tasks + timeline review-audit. approved → `## Code Review` (+ timeline review-audit) = "reviewed AND approved".
- **Produces (on approval):** `## Code Review`. **Appends:** timeline review-audit. **Closure:** → reflect.

### reflect (tier 2)
- **Gate:** `sf-gate reflect <doc> [--code]` (0/1/2). code=true needs `## Code Review`; code=false needs `## Approach Assessment`.
- **Step 2 gather:** always Problem/Premises/Approaches/SC-CN/Approach Assessment; read-if-present Technical Assessment/Decision Audit Trail/Implementation Notes/Code Review/timeline. code=false → code-only sections auto-skip.
- **Step 3 compare:** code=true delivered = Impl Notes+Code Review+tests; code=false = Approach Assessment held?
- **Step 4:** `sf-learn log <slug> <json>` per learning (schema-validated; illegal→non-zero).
- **Step 5:** write `## Retrospective` (4 sections). **Produces:** `## Retrospective`; **Appends:** learnings.jsonl. **Closure:** terminal; learnings → next initiative.

### learn (aux, not a phase)
- Step 1 parse mode (default browse). Step 2 `sf-learn <search|stats|export|prune|log> <slug> [arg]` (file missing=empty F1). Step 3 present.

### Auxiliary skills (no pipeline flow)
- **bdd / tdd** — reference rule-sets (Read-only), consulted by case-review / implement. No steps, no artifacts.
- **codex** — second-opinion adapter (probe/invoke); engine behind `{{OUTSIDE_VOICE}}`.
- **careful / freeze / unfreeze** — PreToolUse safety hooks via `hooks/hooks.json` → `src/hook-cli.ts` (careful=ask on Bash, freeze=deny Write/Edit outside boundary, unfreeze=remove state). Not pipeline phases.
