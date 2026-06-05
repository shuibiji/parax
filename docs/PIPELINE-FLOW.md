# Pipeline Flow — single source of truth

How each skill flows: entry, gate, branches, exception handling, the bin command / engine each
step calls, the artifact each step produces / appends / updates, and how artifacts are named.
Derived from `skills/*/SKILL.md.tmpl` + `src/bin/*` (command layer) + `src/*.ts` (shared lib:
contracts/store/paths/git/safety/routing). Single-consumer command logic lives in its `src/bin/sf-*.ts`.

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
- `routing-declined`            — marker: user declined the first-run routing offer (offer-once state)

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

**Routing setup (first run, tier-2+ preamble):** if project CLAUDE.md lacks `## Skill routing` and no `routing-declined` marker → offer to append `sf-routing` output (namespaced `/strictest-father:<skill>`) to ./CLAUDE.md (gstack-style, project-level). Frontmatter auto-discovery + this explicit block = two layers.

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

---

## Auxiliary skills (each individually)

These are NOT pipeline phases — no design-doc gate, no SC/CN. They are guards, adapters, and
rule-sets invoked on demand or by the pipeline.

### codex (second-opinion adapter)
- **Entry:** "ask codex" / "second opinion" / or injected as `{{OUTSIDE_VOICE}}` by plan/autoplan/review.
- **Step 0 Probe** (`src/codex.probe`): binary present + authed (`codex login status`) + version not known-bad.
  **Exceptions/branch:** standalone + unavailable → stop, advise install; as `{{OUTSIDE_VOICE}}` + unavailable → **degrade to Claude subagent only, do NOT halt caller**; known-bad version → warn non-blocking.
- **Step 1 Mode** (default consult): review (diff pass/fail) · challenge (break it) · consult (open Q).
- **Step 2 Invoke** (`src/codex.invoke`): codex exec with "do not read skill files" guard prefix; present output verbatim.
- **Step 3 as `{{OUTSIDE_VOICE}}`:** codex + independent Claude subagent → consensus table (`src/outside-voice.buildConsensus`): both agree=CONFIRMED; differ=DISAGREE → ask item by item. Each model runs once; DISAGREE never triggers another round. **User sovereignty — never auto-applied.**
- **Produces/consumes:** none (stdout only). **Calls:** `src/codex.ts`, `src/outside-voice.ts`.

### careful (Bash safety guard — always active once installed)
- **Entry:** none (it is a hook, not invoked). Registered in `hooks/hooks.json` → PreToolUse(Bash).
- **Enforcement:** every Bash → `bun ${CLAUDE_PLUGIN_ROOT}/src/hook-cli.ts careful-check` → `src/safety.checkCareful(command)`.
  **Branches:** no command / non-Bash → PASS `{}`; destructive pattern → `{permissionDecision:"ask",message}` (soft — user may proceed). `rm -rf` only whitelisted for build artifacts (node_modules/dist/.next/build); any real path / `..` / shell operator → ask. `--force-with-lease` not flagged.
- **Perf constraint:** hook-cli + safety stay minimal (no engine import — runs once per command).
- **Produces/consumes:** none. **Calls:** `src/hook-cli.ts` + `src/safety.ts`.

### freeze (directory write-freeze — fail-closed)
- **Entry:** "freeze dir" / "lock dir" / 冻结目录.
- **Step 1 Set boundary:** target dir from message or ask; resolve to absolute + verify exists (node:path + fs.existsSync). **Exception:** invalid/unresolvable → stop, write nothing.
- **Step 2 Write state:** write `freeze-dir.txt` (single absolute path) under `~/.strictest-father/` (`src/store.ts`). Confirm boundary + Bash-bypass limit + how to lift.
- **Enforcement:** every Write/Edit → `hook-cli.ts freeze-check` → `src/safety.checkFreeze(boundary,filePath,stateFile)`: no state→PASS; corrupt/`/`/relative boundary→**DENY (fail-closed)**; state file itself→PASS; inside→PASS; outside→**DENY (user cannot override)**. Honest limit: Bash writes (echo >, cp, sed -i) not caught.
- **Produces:** `freeze-dir.txt` (state). **Calls:** `src/store.ts`, `src/safety.ts`, `src/hook-cli.ts`.

### unfreeze (lift the freeze — idempotent)
- **Entry:** "unfreeze" / 解冻.
- **Step 1:** read `freeze-dir.txt` (`src/store.ts`; missing=empty). **Step 2:** no state → no-op ("nothing to do"); else delete `freeze-dir.txt` → hook then passes all paths. Confirm lifted, effective immediately.
- **Updates:** removes `freeze-dir.txt`. **Calls:** `src/store.ts`.

### bdd (BDD rule-set — Read-only reference)
- **Entry:** "BDD rules" / consulted by case-review Step 2+3. **No steps, no artifacts, no flow.**
- **Content:** two-level model (contract vs acceptance), the `### `-block format contract (validated unit; `## SC-N` optional cosmetic), universal + (acceptance) rules, anti-patterns, checklist. Provenance: AutomationPanda Gherkin Guidelines (MIT) + Cucumber BRIEF.
- **Consumed by:** case-review (applies these rules when generating/validating scenarios).

### tdd (TDD rule-set — Read-only reference)
- **Entry:** "TDD" / "write tests first" / consulted by implement Step 3. **No steps, no artifacts, no flow.**
- **Content:** Iron Law (no production code without a failing test first), RED→GREEN→REFACTOR with mandatory Verify, rationalizations table, red flags. Test Command section (don't assume runner; this project: bun test). Companion `testing-anti-patterns.md`. Provenance: Obra superpowers (verbatim).
- **Consumed by:** implement (per-task RED→GREEN→REFACTOR).

---

## Main pipeline串联 (how phases connect)

The pipeline is a **gated chain over ONE design doc** plus side-stores. Each phase is unlocked only
when the prior phase wrote the section its gate reads. The handoff is always: *prior phase writes a
`## ` section → next phase's `sf-gate` checks it (exit 0/1/2) → proceed or stop-with-prompt.*

1. **plan → autoplan.** plan writes the `design.md` (sf-name) with SC/CN + appends profile/timeline.
   No gate between them except "a design doc exists"; autoplan finds the latest doc (`store.ts`).
2. **autoplan fans out → plan-review (always) + tech-review/case-review (code only).** `sf-detect`
   decides code vs noncode. Sub-reviews run **serially, dual-voice**; each writes its section back:
   plan-review→`## Approach Assessment`, tech-review→`## Technical Assessment`+`## Test Plan`+tasks jsonl.
   autoplan writes `## Reviewer Concerns`+`## Decision Audit Trail`, aggregates tasks
   (`sf-tasks-aggregate`→`tasks-aggregated-{pid}.jsonl`), appends timeline review-audit.
3. **autoplan → case-review (code, Step 4).** Once `## Approach Assessment` exists, case-review's
   `sf-gate case-review` passes; it writes `scenarios.md` + the `## Scenarios` pointer.
   **Branch:** noncode → autoplan skips straight toward reflect.
4. **case-review → implement.** `sf-gate implement` requires `## Approach Assessment` + `## Scenarios`.
   implement reads `tasks-aggregated` + scenarios, loops TDD per task, writes `## Implementation Notes`.
5. **implement → review.** `sf-gate review` requires `## Implementation Notes`. review judges Line A
   (`sf-coverage`) + Line B. **Backward edge:** blocking finding → fix-task into `tasks-aggregated`
   (phase=review-fix) → **bounce to implement** → re-review (Line A FULL recompute). Bounded ≤3
   (LLM-instructed, not engine-counted). Approved → writes `## Code Review` (= reviewed AND approved).
6. **review → reflect.** `sf-gate reflect` requires `## Code Review` (code) or `## Approach Assessment`
   (noncode). reflect compares planned vs delivered, logs learnings (`sf-learn log`), writes
   `## Retrospective`. Terminal. learnings.jsonl feeds the NEXT initiative's `{{PRIOR_LEARNINGS}}` load.

**Cross-cutting (every phase):** resolve `slug` once at entry (`sf-slug`); load prior learnings
(`{{PRIOR_LEARNINGS}}`); optional `{{OUTSIDE_VOICE}}` (codex+subagent). **Guards** (careful/freeze)
run as hooks orthogonally on every Bash/Write/Edit regardless of phase.

**Backward edges (bounded ≤3):** review→implement (review-fix), review→autoplan (option C: change
SC/scope → backbone re-review), autoplan re-run (taste/Decision-Audit veto). All share one global cap.
