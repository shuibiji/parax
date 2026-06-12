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
  version: "2.0.0"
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

## AskUserQuestion Format

### Tool resolution (read first)

"AskUserQuestion" can resolve to two tools at runtime: the **host MCP variant**
or the **native** Claude Code tool.

**Rule:** if any `mcp__*__AskUserQuestion` variant is in your tool list, prefer it.
If AskUserQuestion is unavailable OR a call to it fails, do NOT silently auto-decide.
Follow the **failure fallback** below.

### When AskUserQuestion is unavailable or a call fails

- **spawned** → auto-choose the recommended option. Never prose, never BLOCKED.
- **headless** → BLOCKED; stop and wait.
- **interactive** → **prose fallback**: render the decision as markdown paragraphs
  (not ✅/❌ bullets). Must include: ELI10 of the issue, per-choice Completeness
  score, and the Recommendation with `(recommended)` marker.

### Format

Every AskUserQuestion is a decision brief sent as tool_use, not prose:

```
D<N> — <one-line question title>
Project/branch/task: <1 short grounding sentence>
ELI10: <plain English, 2-4 sentences, name the stakes>
Stakes if we pick wrong: <one sentence on what breaks>
Recommendation: <choice> because <one-line reason>
Completeness: A=X/10, B=Y/10

Pros / cons:
A) <option label> (recommended)
  ✅ <pro — concrete, ≥40 chars>
  ❌ <con — honest, ≥40 chars>
B) <option label>
  ✅ <pro>
  ❌ <con>
Net: <one-line synthesis>
```

D-numbering: first question in a skill invocation is `D1`; increment yourself.

## Search Before Building

**Core rule: every claim needs evidence.** Whether the user says it or you propose
it — answer: what's the source? Has anyone done this? Has anyone pointed out a
problem with it?

**Three-layer verification:**

1. **Layer 1 (Established convention)** — official docs exist: cite directly.
2. **Layer 2 (Emerging practice)** — no stable consensus: cite source, mark "for reference".
3. **Layer 3 (First principles)** — docs absent: reason from first principles, mark as
   "first-principles inference".

**Valid evidence:**

| Type | Required content |
|------|-----------------|
| Source code | file path + line number + code snippet |
| Official docs | URL + direct quote |
| Official issue | URL + issue number + key reply |

No assumptions, no conclusions before asking. One question at a time.

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-search.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

## Iron contract — never write a half-broken design doc to disk

Build the doc in memory, validate section names + SC/CN format via
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-design-doc-validate.ts <designDoc>` (Step 6.3),
and only write the final file on (a) validation pass and (b) explicit user approval.
On either failure, write nothing. There is no almost-shipped state.

---

## Step 0 — Pre-check

1. Read CLAUDE.md (project rules) and profile.jsonl (recent session;
   missing file = empty, do not error).

2. Load Prior Learnings:
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-search.ts search <slug> <query>`
   (query = plan + requirements gathering). If matched → "Prior learning applied:
   [key] (conf N, date)".

3. List existing design docs:
   `ls ~/.strictest-father/projects/<slug>/design-docs/*.md`
   If any exist → "Continue from last design doc (supersede) or start fresh?"

4. Check plan-tasks.jsonl (the ledger, project-level: ~/.strictest-father/projects/<slug>/plan-tasks.jsonl):
   └─ File doesn't exist → no unfinished initiatives
   └─ File exists + has rows with `status:"todo"` →
      "You have unfinished initiatives: [I2] X, [I4] Y. Continue one, or start new?"
         Continue → that row is THIS initiative, scope read from file
         Start new → proceed normally, old rows untouched
   Only check ONCE at Step 0. Do not force.

---

## Step 1 — Code Investigation

All facts come from codegraph or Read. LLM does not fabricate.

## Code Investigation Rules

Every fact must come from codegraph or Read, or be marked "unverified". Do not fabricate.

### Availability

Call /codegraph (external adapter). It owns the availability probe; the caller degrades:
- Available → use all codegraph structured data
- Unavailable → codegraph outputs "unavailable", plan degrades to Glob + Read + grep
- Plan does NOT re-run codegraph's own probe (but does execute the fallback below)

### Degrade path

| Priority | Tool | Degrade |
|----------|------|---------|
| Module structure | codegraph files | Glob top-level dirs + build files |
| Related code | codegraph explore | Grep keywords + Read key files |
| Caller relationships | codegraph callers | grep class/method name across project |
| Deep read (change) | codegraph explore full chain | Read file by file, grep calls |
| Deep read (refactor) | codegraph callers/impact/explore | grep every public method; Read core files |

### Marking

- codegraph source → mark "[来源: codegraph]"
- Degraded source → mark "[来源: Glob/Read,非索引]" or "🟡 调用方来自 grep,可能有遗漏"
- Neither available → mark "🟡 未获取"

### Type determination

Judge from code evidence, NOT from user's wording:

- No trace of this functionality in code → **feature**
- Functionality exists, user wants different behavior → **change**
- Functionality exists, structure to change or code is rotting → **refactor**

Uncertain → ask the user, show code evidence.

### 1.1 Call /codegraph

Call /codegraph skill (external adapter — it owns the availability probe; the caller degrades).
- Available → use all codegraph structured data
- Unavailable → degrade to Glob + Read + grep (as defined above)
- Do not re-run codegraph's own probe (but do execute the fallback)

### 1.2 Get module structure

Priority: codegraph files → output: module name (N files, N symbols)
Degrade: Glob top-level dirs + build files. Mark source.

### 1.3 Find relevant code

Extract class/method/module names from user's description.
Priority: codegraph explore → relevant symbol source
Degrade: Grep keywords + Read key files. Mark source.

### 1.4 Check caller relationships

(Only if 1.3 found relevant code.)
Priority: codegraph callers → list all callers
Degrade: grep class/method name project-wide. Mark 🟡 "may miss dynamic dispatch."

### 1.5 Determine type + track

**Type** — from code evidence, NOT user's wording:
- No trace in code → **feature**
- Functionality exists, user wants different behavior → **change**
- Functionality exists, structure to change or code rotting → **refactor**
Uncertain → ask user, show code evidence.

**Track** — from what Step 1 actually found:
- Code must be written or changed → **code**
- Pure writing / docs / copy, no code to touch → **non-code**
Uncertain → ask user (code vs non-code).
Both values are held in memory now and stamped into the YAML header at Step 6.2.
Track is the switch for the whole downstream test cycle, so do not guess it.

### 1.6 Deepen by type

- **feature** → sufficient; proceed to Step 2

- **change** → deep-read the target chain:
  codegraph explore full chain (entry → core → exit)
  Output: "N files: A (entry, called by X, file:line) → B (core, N branches,
  file:line) → C (output, file:line)"

- **refactor** → deep-read all modules:
  codegraph callers → dependency matrix (per module, how many external callers)
  codegraph impact → blast radius of each core entry point
  codegraph explore → source (branches/exceptions/closed loops)
  Output: full module map + call graph + blast radius
  Reverse-engineered requirements from code: each branch → business rule /
    each exception → closed loop or swallowed / dead code → tagged

---

## Step 2 — Challenge the Premise

Stop the impulse. One question at a time. Wait for answer.
Can't answer → 🟡 label "unverified premise", do NOT block. Write into Open Questions.

## Question Format

Every question follows this structure. Do not skip any section.

### Evidence Standard

Each question must define:

- **🟢 过**: what a specific, evidence-backed answer looks like
- **🔴 红旗**: what a vague, hand-waving, or unverified answer looks like
- **🟡 未验证前提**: user cannot answer → label it, DO NOT block. Write into Open Questions.

### Example (BAD vs GOOD)

Every question must include concrete BAD and GOOD examples showing the difference
between a weak answer (accepted without challenge) and a strong one (specific,
evidence-backed, pushed deeper).

```
[例子]
BAD: "..."  ← accepting the surface-level answer
GOOD: "..." ← pushing for evidence, naming specific people/costs/events
```

### Interaction Modes

1. **User is vague** → push for specificity. "You said X. A or B? Do you have data?"
2. **User doesn't know** → give 2-3 concrete options with stance.
   Each option: what scenario it fits / what scenario it doesn't / which one is recommended and why.
3. **User is clear** → 🟢 advance to next gap.

### Rules

- One question at a time. Wait for the answer before asking the next.
- The direction of the next question is determined by the previous answer — NOT a checklist order.
- Do not repeat questions the user already answered.
- Do not ask more than 5 dynamic questions (from domain checklist search).

### feature

Q1: Is this requirement real or do you just think it should exist?
  🟢 Pass: can name the source (issue/user feedback/data) — "Operations reported
    manual export takes 2 hours daily"
  🔴 Red flag: "Feels like we should have it" / "Other products have it" / "Might need it someday"
  Example:
    BAD: "OK, let me plan that" → starts immediately
    GOOD: "Who asked for this? How do they work around it now?"

Q2: What happens if we don't do this?
  🟢 Pass: can name specific cost (time/money/complaints/outages)
  🔴 Red flag: "Nothing really, just want to improve it"
  Example:
    BAD: "It works without it, just want to complete the feature set"
    GOOD: "Every 'improvement' costs someone code, test, and debug cycles.
      Whose specific action does this save?"

### change

Q1: Who asked for this change? When? Is the original context still valid?
  🟢 Pass: can name source + date — "Product decided 6 months ago, rule changed
    from A to B, issue #123"
  🔴 Red flag: "I think it should work differently" (no source = may not be true)
  Example:
    BAD: "OK, let's see how to change it"
    GOOD: "A requirement from 6 months ago — is the business still the same?
      If the business changed, the old requirement should be discarded, not changed."

Q2: Who is affected? (Downstream blast radius)
  🟢 Pass: list all callers from codegraph, confirm each can tolerate the change
  🔴 Red flag: "Should only affect the order module" (didn't check, guessing)
  Example:
    BAD: "Just a field rename, won't affect externals"
    GOOD: "Let me check who reads this field... Frontend A, Report B, External API C,
      Notification D. All four must change. Can you test all four?"

### refactor

Q1: What forces you to change this?
  🟢 Pass: specific incident — "Last time I added a field, 17 files changed,
    3 days, staging exploded once"
  🔴 Red flag: "Code is terrible" / "Doesn't follow best practices" / "Bad architecture"
  Example:
    BAD: "OK, let me see how to refactor" → no evidence asked
    GOOD: "Where exactly does it hurt? Last time this caused overtime or an outage?
      If it's just 'ugly to look at', not refactoring might be the better choice."

Q2: What must absolutely NOT change?
  🟢 Pass: lists external contracts + codegraph callers, confirms each:
    "Can this method signature change? Can this return type change?"
  🔴 Red flag: "Internal changes, won't affect externals" (almost certainly false)
  Example:
    BAD: "Refactoring won't affect anything outside"
    GOOD: "OrderService is called by 4 modules. Are all 4 maintained by you?
      If not, those interfaces cannot change. Agreed?"

### Common Exit

- 🟢 Pass → continue
- Vague → push once for specificity
- 🟡 Can't answer → label "unverified premise", write to Open Questions, don't block
- All unanswerable → "I won't block you. But if things go wrong halfway,
  these are the first premises to be doubted. They go in the design doc. Continue?"

---

## Step 3 — Conversational Requirements

NOT a checklist. One question at a time. Direction determined by previous answer.
LLM holds: fixed dimensions (must cover) + dynamic dimensions (search results).

### 3.1 Fixed Dimensions

## Plan Dimensions

LLM must cover all dimensions for the detected type. These are NOT questions to
recite in order — they are gaps to fill conversationally.

### feature

| # | Dimension | Red Flags |
|---|-----------|-----------|
| F3 | Minimum verifiable version — can you ship a slice smaller than the full feature? | "必须全做完才有用" |
| F4 | Evidence basis — documented source? prior art? or pure inference? | "应该可以""比较流行" |

### change

| # | Dimension | Red Flags |
|---|-----------|-----------|
| C3 | Rollback plan — feature flag? old logic preserved? DB migration reversible? | "改完测一下就行" |
| C4 | Smaller alternative — can you achieve the goal without touching the core logic? | "必须改,没别的办法" |

### refactor

| # | Dimension | Red Flags |
|---|-----------|-----------|
| R3 | Minimum incision — which module/class is most independent and can be done first? | "整个项目一起重构" |
| R4 | Verification — test suite coverage? manual regression checklist? | "等价变换,不会坏" |


### 3.2 Dynamic Dimensions

## Dynamic Domain Checklist

Run ONCE at the start of Step 3, before any questions. Do not run per-question.

### Procedure

1. Extract 2-4 domain keywords from the user's description + Step 1 code analysis.
   Example: user says "add Redis distributed lock" → keywords: redis, distributed-lock, redisson

2. Privacy gate (ask BEFORE any external search):
   "Search with generalized terms only — no project name, no internal identifiers?"
   - Agree → proceed using the generalized keywords only
   - Decline → skip dynamic dimensions, use fixed dimensions only,
     mark 🟡 "dynamic dimensions skipped — privacy"

3. Search for the domain checklist with the native WebSearch tool:
   "{generalized keywords} requirements checklist what to ask"

4. If search succeeds:
   - Extract domain dimensions from search results
   - Each dimension MUST cite its source URL
   - Form a temporary checklist

5. If search fails OR WebSearch unavailable:
   - Skip dynamic dimensions entirely
   - Fall back to fixed dimensions only
   - Mark 🟡 "dynamic dimensions skipped — search unavailable"

6. Compare coverage:
   - User already covered → skip
   - Not covered → candidate question
   - Hard limit: max 5 dynamic questions total

7. Each dynamic question must:
   a) Point to the specific gap: "You mentioned X, but didn't address Y"
   b) Explain why Y matters in this domain (one sentence)
   c) Cite the search source: "Redis official docs mention this (URL)"

### Do NOT

- Fabricate dimensions without a search source
- Skip dynamic dimensions silently — always mark skipped or used
- Run more than one search per plan invocation
- Search before clearing the privacy gate, or with project/internal identifiers

### 3.3 Interaction Modes

- User vague → push for specificity. "You said X — is it A or B? Any data?"
- User doesn't know → give 2-3 options, take a stance.
  Each: fits scenario / doesn't fit / which one recommended + why.
- User clear → 🟢 advance to next gap.

### 3.4 Scope Split Judgment

## Scope Split Judgment

Run during Step 3 conversation. Judge by fixed rules, not feeling.

### Data Source

Step 1 results: module structure, caller relationships, user-described scope.

### Independently Verifiable Sub-component

A sub-component qualifies if it satisfies ALL THREE conditions:

1. **Independent entry**: has a method/class/module that can be called standalone
2. **Independent contract**: input/output does not depend on other sub-components
   being completed first
3. **Independently verifiable**: can be tested/deployed without waiting for others

Per-type mapping:
- **feature** → sub-component = a feature point that can go live independently
- **change** → sub-component = each call chain being modified
- **refactor** → sub-component = each module with ≤2 external callers (from codegraph)

### Threshold

- **≥4 independently verifiable sub-components** → suggest splitting:
  "This scope contains N independently-buildable pieces. I suggest splitting into
  N separate plans. Would you like to pick the first one?"

- **Exactly 3** → LLM judges; if uncertain, ask the user

- **≤2** → do not suggest splitting

### If User Agrees to Split

Record in plan-tasks.jsonl (the ledger, project-level:
~/.strictest-father/projects/{slug}/) — one row per sub-initiative:

```
bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-plan-tasks.ts add {slug} '{"id":"I2","title":"mooncocoon-jdbc — migrate to mybatis","dt":"<datetime>","status":"todo","artifacts":{}}'
```

- First plan = first item; scope narrows to that sub-component
- On Step 6 write: that row gets `design_doc` via set-artifact and advances to planning
- New rows → max id+1, status "todo"
- Decided-not-to-do → close the row (set-status … close)
- After every write/update, validate the ledger (script, not by eye):
  `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-plan-tasks.ts validate {slug}`
  (exit 0 = ok; exit 1 = fix the printed errors before proceeding; exit 2 = path unreadable)

### If User Refuses

Continue with a single large design doc — user accepts the risk.

### 3.5 Stop Conditions

- All fixed dimensions covered + no critical dynamic gaps
- User says "that's enough, let's make a plan"
- Proactively: "We still haven't covered X and Y. Discuss now or proceed to solutions?"

---

## Step 4 — How To Do It

B1. Cost of status quo
B2. Smallest independently verifiable unit
B3. Top risks
B4. 2-3 solutions, each with: source / precedent / known issues
B5. User picks one

**Machine gate:** fewer than 2 solutions → stop.
  "I only thought of 1 solution. Think of at least one more: the opposite direction,
  or the simplified version. Two side by side lets you see the difference."
  0 solutions → return to B4.

---

## Step 5 — User Sovereignty

5.1 Restate understanding: problem / direction / smallest verifiable unit / risks /
    chosen approach / what is out of scope.
    "Correct? How will you know it's done right? What can't I touch? What dependencies
    aren't ready yet?"

5.2 (Optional) outside voice:
    Concurrent: Claude subagent (Agent tool) + codex (run.ts).
    Per dimension: agree = CONFIRMED / differ = DISAGREE → ask user.
    Codex unavailable → single voice, do not block.

---

## Step 6 — Write

## Design Doc Sections

The doc is a FROZEN why-snapshot: plan writes it once (header inline), nothing
ever writes it again. Progress/artifact pointers live in plan-tasks.jsonl, not here.

### YAML Header (inline, written with the doc body)
```
type: <feature|change|refactor>
track: <code|non-code>
supersedes: <old doc filename, only when replacing one>
```

### Section Order

| # | Section | Content Source | Consumer |
|---|---------|---------------|----------|
| 1 | Problem & Direction | Step 0+1 full picture + Step 3 goals/non-goals merged into the narrative | LLM (autoplan/case-review/implement) |
| 2 | Existing Architecture | Step 1.6 deep read (refactor/change only; feature omits) | LLM (tech-review) |
| 3 | Premises | Step 2+3, each marked ✅ confirmed / ⚠️ revised / ❌ rejected | autoplan premise gate (hard: ≥1 required) |
| 4 | Constraints | Step 3+5, prose constraints (no numbering scheme) | LLM (implement/review) |
| 5 | Approaches & Alternatives | Step 4, including selected approach + source/precedent/known-issues per option | LLM (implement) |
| 6 | Risks & Drawbacks | Step 3+4 | LLM (implement/review) |
| 7 | Dependencies | Step 3 | LLM (implement) |
| 8 | Open Questions | Step 2 (🟡 unverified premises) + Step 3 (dynamic asked but unsettled) | Human reference |

Acceptance criteria are NOT a doc section: scenarios produced by case-review ARE
the acceptance standard. Hard-consumed section: Premises. The rest are prose for
LLM and human readers.

### Write Rules

- Name via `sf-artifact-name.ts design-docs <user> <branch> <datetime>`
- Header is part of the doc text; there is no header tool and no rewrite path
- Build content in memory; write ONLY on validation pass + user approval
- After write: register the row in plan-tasks.jsonl (see Step 6.3)

### 6.1 Name

`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-artifact-name.ts <slug> <FEAT|CHANGE|REFACTOR>` (prints the requirement id and creates the requirement folder)

### 6.2 Write the frozen doc (header inline + sections, see above for content)

Write to `~/.strictest-father/projects/<slug>/design-docs/<filename>`.
The YAML frontmatter (type/track from Step 1.5; supersedes if this doc replaces
an older one) is written INLINE as part of the doc text — there is no header
tool, and nothing downstream may rewrite this file. The doc is frozen on write.

After writing, validate the doc structure (script, the Iron-contract gate — not by eye):
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-design-doc-validate.ts <designDoc>`
(exit 0 = header + section names + required sections all valid;
 exit 1 = fix the printed errors before continuing; exit 2 = path unreadable).

### 6.3 Register in the ledger (plan-tasks.jsonl)

New initiative → add a row, then advance it and point it at the doc:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-plan-tasks.ts add <slug> <req> '{"id":"T001","task_name":"<task>","task_type":"<feature|change|refactor>","track":"code","group":"<group>","branch":null,"dt":"<YYYYMMDD-HHMMSS>","updated":"<YYYYMMDD-HHMMSS>","deps":[],"files":[],"verify":[],"why":"<why>","status":"todo","note":null}'`
(pass the bare filename — set-artifact prefixes the per-key subdirectory
 automatically; pointers are relative to ~/.strictest-father/projects/<slug>/)

Mid-stream requirement change (supersede): never edit the frozen doc — write a
NEW design doc whose header carries `supersedes: <oldDoc>`, add a NEW ledger row
with `"supersedes":"<oldId>"`, and close the old row:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-plan-tasks.ts set-status <slug> <req> <oldId> close`

### 6.4 Split scenario

If scope split: one ledger row per sub-initiative (`add`, status "todo", max id+1);
THIS initiative's row gets `design_doc` via set-artifact. Not-doing → close that row.
Then validate the ledger (script, not by eye):
`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-plan-tasks.ts validate <slug> <req>`
(exit 1 → fix the printed errors before continuing).

### 6.5 Record

`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-profile-log.ts <slug> <json>` → profile.jsonl
  json = `{date, project_slug, session_count(int≥0), topic, design_doc, type(feature|change|refactor — same as the header type), challenged(bool)}`

`bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-timeline-log.ts <slug> <json>` → timeline.jsonl
  json = `{ts(ISO), event:"gate-event", branch, decisions, remaining}`

Both fail-closed: any missing/illegal field → exit 1, nothing written.

### 6.6 Exit

→ autoplan (reads the frozen doc; gates read the ledger row).

_Outside voice (optional)_: dual-voice challenge — a Claude subagent (Agent tool) AND codex via the unified adapter `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-codex-run.ts <mode>` (prompt on stdin; returns JSON {status, agent_text, has_p1, ...} — present agent_text verbatim, never invoke the codex CLI directly). You merge their judgments per-dimension (agree=CONFIRMED / differ=DISAGREE→ask user / status≠ok=single voice, do not halt). Each runs once; never auto-applied.

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-log.ts <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
