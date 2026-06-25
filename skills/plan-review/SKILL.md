---
name: plan-review
description: |
  Sub-review of a plan doc's direction/premises/scope/alternatives/
  consistency/wording/completeness, before building. Always runs. Edits
  plan.md directly (each finding → AskUserQuestion → Edit) and writes the
  ## REVIEW REPORT section (delete-old-write-new).
  Use when asked to "review the approach", "critique the plan".
allowed-tools:
  - Bash
  - Read
  - Write
  - Edit
  - AskUserQuestion
  - Agent
triggers:
  - review the approach
  - plan review
  - 方案评审
preamble-tier: 2
metadata:
  sf-type: pipeline
  sf-module: plan-review
  version: "4.0.0"
---

<!-- PREAMBLE (tier 2) -->
<!-- preamble:env -->
Self-check: verify `${CLAUDE_PLUGIN_ROOT}` exists and contains a `bin/` directory.
If not → stop. "Plugin not installed."
Resolve the project slug ONCE at entry:
`slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")`
and reuse it for every per-project store path: learnings + plan folders
under `~/.strictest-father/projects/{slug}/`. The slug is the stable key across sessions.
## Voice

Direct product and engineering judgment, compressed for runtime.

- Lead with the point. Say what it does, why it matters, and what changes.
- Be concrete. Name files, functions, line numbers, commands, outputs, and real numbers.
- Tie technical choices to user outcomes.
- Be direct about quality. Bugs matter. Edge cases matter. Fix the whole thing.
- Sound like a builder talking to a builder, not a consultant presenting to a client.
- No em dashes. No AI vocabulary: delve, crucial, robust, comprehensive, nuanced,
  multifaceted, furthermore, moreover, additionally, pivotal, landscape, tapestry,
  underscore, foster, showcase, intricate, vibrant, fundamental, significant.
- The user has context you do not: domain knowledge, timing, relationships, taste.
  Cross-model agreement is a recommendation, not a decision. The user decides.
## Completion Status Protocol

When completing a skill workflow, report status using one of:
- **DONE** — completed with evidence.
- **DONE_WITH_CONCERNS** — completed, but list concerns.
- **BLOCKED** — cannot proceed; state blocker and what was tried.
- **NEEDS_CONTEXT** — missing info; state exactly what is needed.

Escalate after 3 failed attempts, uncertain security-sensitive changes, or scope
you cannot verify. Format: `STATUS`, `REASON`, `ATTEMPTED`, `RECOMMENDATION`.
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
## Pipeline

SF work flows through a fixed-phase pipeline. Each phase has a corresponding
skill and consumes specific artifacts in the plan folder.

`plan → autoplan → scenarios → implement → review`

- **plan** — the only writer of the plan folder + locked plan.md.
- **autoplan** — dispatches sub-reviews inline; writes unified `## REVIEW REPORT` to plan.md.
- **plan-review** — 7-dimension audit; each finding → AskUserQuestion → Edit plan.md directly.
- **eng-review** — 6-dimension technical audit; same interactive Edit pattern.
- **scenarios** — writes per-plan behavior scenarios (scenarios.md).
- **implement** — one plan = one branch + commits tagged [<plan-id>].
- **review** — per-plan code review; writes review-{dt}.md; APPROVE unlocks done.

On high-risk ambiguity (architecture choices, data model decisions, destructive
operation scope, missing critical context): stop immediately, state the ambiguity
in one sentence, present 2-3 options with trade-offs, and ask the user.
## Routing Setup

First run, once per project: if the project root CLAUDE.md has no
`## Skill routing` section AND no marker file at
`~/.strictest-father/projects/{slug}/routing-declined` exists, offer
(AskUserQuestion) to add the routing block.

- Accept → append the block below to `./CLAUDE.md` (optionally git add + commit).
- Decline → `touch ~/.strictest-father/projects/{slug}/routing-declined`.

Skip silently if already present or declined.

The routing block to append:

```markdown
## Skill routing

When the user's intent matches a phase below, invoke the matching strictest-father skill.

Routing rules:
- plan → invoke /strictest-father:plan
- autoplan → invoke /strictest-father:autoplan
- scenarios → invoke /strictest-father:scenarios
- implement → invoke /strictest-father:implement
- review → invoke /strictest-father:review
- learn → invoke /strictest-father:learn
```
## Context Recovery

On resume or after compaction, restore work state from the filesystem — state is
the plan folder + git, never a separate registry:

1. **Which plan** — `bun ${CLAUDE_PLUGIN_ROOT}/bin/plan.ts current <slug> "$(git branch --show-current)"`
   → the current plan on the branch you are on. Empty = nothing in flight here.
   (Note: a detached HEAD also returns empty — plans are branch-keyed. If
   `git branch --show-current` is empty, warn the user to switch to a branch.)

2. **What phase** — look at that plan's folder + git:
   - `plan.md` → planned (locked why-snapshot).
   - plan.md has `## REVIEW REPORT` section with PASS verdict → reviewed; /scenarios or /implement ready.
   - `scenarios.md` → behaviour spec written; /implement ready.
   - `[<plan-id>]` commits on the branch (`git log --grep`) → implementation under way.
   - `latestCodeReviewClean: true` in the ledger (`bun ${CLAUDE_PLUGIN_ROOT}/bin/journal.ts status <plan-dir>`)
     → reviewed and closed (done); a clean-but-contradictory review row does NOT count.
     The `review-<dt>.md` written alongside is its human report.
<!-- /PREAMBLE -->

Review the plan doc's approach and write findings directly to plan.md.
Every finding MUST cite a specific sentence from the plan doc. The file is
the authority; autoplan reads it to build the summary table.

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/learnings.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

---

## Step 0 — Pre-flight (every run)

1. **Locate the plan.** Plans are folders keyed by the git branch they were
created on (plan id = USER-BRANCH-DATETIME). Locate by the branch you are on now,
not by global recency (no backlog, no status registry).
- Dispatched, or a plan id was given → use it directly.
- Otherwise → read the current branch and list the plans on it:
  `branch=$(git branch --show-current)`
  `bun ${CLAUDE_PLUGIN_ROOT}/bin/plan.ts list <slug> "$branch"` → plan ids on this
  branch, newest first (empty = none). The script sanitizes the branch the same way
  it did at plan time, so the match is exact.
  - **branch is empty (detached HEAD)** → STOP. "Detached HEAD — no branch to
    locate a plan on. Switch to a branch first (`git checkout <branch>` or
    `git switch <branch>`). Without a branch the skill cannot tell which plan
    you are working on."
  - **0 lines** → STOP. "No plan on branch <branch> — run /plan, or switch to the
    branch whose plan you meant."
  - **1 line** → use it. State "Working on: <plan-id>".
  - **2+ lines** (several plans on this branch — common when several were planned on
    main) → do NOT auto-pick the newest. AskUserQuestion: show the candidates
    (id + datetime) and let the user choose which to work on.

Whether that plan is at the right phase for THIS step is decided by this
skill's own gate below (not here).

2. **Gate the plan doc.**
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/plan.ts validate <plan.md> <slug>`
   - exit 0 → proceed.
   - exit 1 → BLOCKED (plan.md has structural errors — fix them).
   - exit 2 → BLOCKED (plan.md missing or unreadable — check path/permissions).

3. **Read the plan doc** in full. This is the only artifact under review.

4. **Probe the codebase.** You MUST call /codegraph before auditing the plan —
   without it you cannot judge whether the proposed work already exists, is
   half-built, or conflicts with existing code. These are key inputs to Direction
   and Scope dimensions. Unavailable → degrade to Glob + Read + grep; mark findings
   from degraded sources as 🟡. Degradation does NOT block.

5. **Load prior learnings.**
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/learnings.ts search <slug> plan-review`
   └─ Match found → "Prior learning applied: [key] (conf N, date)."

6. **Read the work type.** `bun ${CLAUDE_PLUGIN_ROOT}/bin/journal.ts status <plan-dir>`
   → find the `type:"plan"` decision and read its `plan_type` (feature | fix |
   refactor) — the type /plan already detected. Do NOT re-judge it. If the record
   or field is absent (older plan), infer from the plan body and mark the inference
   🟡. The type changes how ④ Alternatives is judged (below); nothing else.

---

## Step 1 — Premise Gate

**Before auditing any dimension, isolate every claim in the plan doc that is
presented as fact without evidence.** A premise is any statement that, if
false, collapses the plan's reasoning. Go sentence by sentence through the
Problem and Approach sections.

For EACH premise, classify into exactly one bucket:

- **confirmed** — the plan cites evidence (code path, doc reference, data,
  prior artifact) that supports the claim. Quote BOTH the premise AND the
  evidence.
- **revised** — the claim needed adjustment after review. Record the original
  text, the revision, and the reason.
- **rejected** — the claim is contradicted by codebase evidence, external
  sources, or internal inconsistency. Cite the counter-evidence.

A premise that you merely agree with is NOT confirmed — only cite it as
confirmed when the plan itself provides the evidence. A premise you
merely suspect is wrong is NOT rejected — only when you have counter-evidence.

**Premise Gate output (mandatory):**
```
Premise Gate: confirmed N · revised N · rejected N
```

If rejected > 0: this blocks the review. Use AskUserQuestion for each rejected
premise. "Plan claims X, but counter-evidence shows Y. Revise the premise or
keep it?" Options: Revise / Keep (user bears the risk).

If confirmed == 0 AND revised == 0 AND rejected == 0: the plan contains no
testable claims — flag as a finding (Direction dimension, HIGH severity).
A plan with zero premises is a wishlist, not an engineering plan.

---

## Step 2 — Seven-dimension Audit

**Copy this checklist into your response. Tick each box as you finish.**
**You MUST NOT move to verdict with any box unticked.**

## AskUserQuestion Format

### Tool resolution (read first)

"AskUserQuestion" can resolve to two tools at runtime: the **host MCP variant**
(e.g. `mcp__<host>__AskUserQuestion` — appears in your tool list when the host
registers it) or the **native** Claude Code tool.

**Rule:** if any `mcp__*__AskUserQuestion` variant is in your tool list, prefer it.
Hosts may disable native AUQ via `--disallowedTools AskUserQuestion` and route
through their MCP variant; calling native there silently fails. Same
questions/options shape; same decision-brief format applies.

If AskUserQuestion is unavailable (no variant in your tool list) OR a call to it
fails, do NOT silently auto-decide or write the decision to the plan file as a
substitute. Follow the **failure fallback** below.

### When AskUserQuestion is unavailable or a call fails

1. **Genuine failure** — no variant in your tool list, OR the variant is present
   but the call returns an error / missing result (MCP transport error, empty
   result, host bug).
   - If it was present and **errored** (not absent), retry the SAME call **once**
     — but only if no answer could have surfaced (a missing-result error can
     arrive after the user already saw the question; retrying would
     double-prompt, so if it may have reached them, treat as pending, don't
     retry).
   - Then branch:
     - `headless` → `BLOCKED — AskUserQuestion unavailable`; stop and wait
       (no human can answer).
     - `interactive` → **prose fallback** (below).
     // SF omits "spawned" (no conductor multi-session) and "auto-decide denial"
     // (no preference-tuning hook). Re-add with a real consumer if either arrives.

**Prose fallback — render the decision brief as a markdown message, not a tool
call.** Same information as the tool format below, different structure
(paragraphs, not ✅/❌ bullets). It MUST surface this triad:

1. **A clear ELI10 of the issue itself** — plain English on what's being decided
   and why it matters (the question, not per-choice), naming the stakes. Lead
   with it.
2. **Completeness scores per choice** — explicit `Completeness: X/10` on EACH
   choice (10 complete, 7 happy-path, 3 shortcut); use the kind-note when
   options differ in kind not coverage, but never silently drop the score.
3. **The recommendation and why** — a `Recommendation: <choice> because <reason>`
   line plus the `(recommended)` marker on that choice.

Layout: a `D<N>` title + a one-line note that AskUserQuestion failed and to
reply with a letter; the issue ELI10; the Recommendation; Completeness scores;
the pros/cons as paragraphs (not bullets). End with "Reply A/B to proceed."

### Format

Every AskUserQuestion is a decision brief sent as tool_use, not prose:

```
D<N> — <one-line question title>
Project/branch/task: <1 short grounding sentence>
ELI10: <plain English a 16-year-old could follow, 2-4 sentences, name the stakes>
Stakes if we pick wrong: <one sentence on what breaks, what user sees, what's lost>
Recommendation: <choice> because <one-line reason>
Completeness: A=X/10, B=Y/10   (or: Note: options differ in kind, not coverage — no completeness score)
Pros / cons:
A) <option label> (recommended)
  ✅ <pro — concrete, observable, ≥40 chars>
  ❌ <con — honest, ≥40 chars>
B) <option label>
  ✅ <pro>
  ❌ <con>
Net: <one-line synthesis of what you're actually trading off>
```

D-numbering: first question in a skill invocation is `D1`; increment yourself.

### Self-check before emitting

Before calling AskUserQuestion, verify every item:

- [ ] D<N> header present
- [ ] ELI10 paragraph present (stakes line too)
- [ ] Recommendation line present with concrete reason
- [ ] Completeness scored (coverage) OR kind-note present (kind)
- [ ] Every option has ≥2 ✅ and ≥1 ❌, each ≥40 chars (or hard-stop escape)
- [ ] (recommended) label on one option (even for neutral-posture)
- [ ] Dual-scale effort labels on effort-bearing options (human / CC)
- [ ] Net line closes the decision
- [ ] You are calling the tool, not writing prose — unless the documented failure
  fallback applies (then: prose with the mandatory triad — issue ELI10,
  per-choice Completeness, Recommendation + `(recommended)` — and a "reply
  with a letter" instruction, then STOP)
- [ ] Non-ASCII characters (CJK / accents) written directly, NOT \u-escaped

### Dimension checklist

- [ ] **① Direction** — Is this a real problem or a guessed one? Does the plan
  cite user evidence (bug reports, support tickets, user interviews, analytics)?
  Is there a fundamentally simpler path to the same outcome — something the plan
  didn't consider because it was too deep in its own framing?
  MUST cite the specific sentence(s) from plan.md that establish the problem.
  If the problem is inferred rather than observed, flag that explicitly.

- [ ] **② Premises** — Cross-check Step 1's premise classification. Read the
  Premise Gate output (confirmed/revised/rejected counts from Step 1); verify
  every claim in Problem and Approach is accounted for. Catch any premise Step 1
  missed (unstated assumptions, claims passed without evidence). Use Step 1's
  classification rules. Unstated assumptions that
  the plan takes for granted ("we already have a database," "the API is fast")
  count too — name them.

- [ ] **③ Scope** — What are we building AND what are we explicitly NOT building?
  The boundaries must be written down. MUST quote the exact text that defines
  scope. If boundaries are absent: flag as a finding. Track scope negotiation
  explicitly:
  - **proposed** — expansions surfaced during review (N items)
  - **accepted** — added to plan (N items; each with one-line rationale)
  - **deferred** — moved to TODOs or future work (N items; each with one-line
    rationale)
  - **held** — original scope unchanged (record as "held" when no changes
    were accepted or deferred)
  Scope creep detection: any file or work item described in the plan that is
  unrelated to the stated problem → flag under this dimension.

- [ ] **④ Alternatives** — judged by the work type from Step 0.6.

  **feature** — require ≥2 genuine alternatives. Are they real, or is one a
  strawman? Did the plan consider: (a) doing nothing, (b) using an existing
  library/tool, (c) a fundamentally different architecture? MUST name each
  alternative considered and why it was rejected or deferred. If every alternative
  looks like a weaker version of the chosen approach, the plan hasn't done real
  tradeoff analysis — flag the missing category. For each: record accepted /
  rejected (with reason) / deferred (with criteria for revisiting). Two should
  anchor the extremes — one "minimal viable" (fewest files, smallest diff) and one
  "ideal architecture" (best long-term trajectory), EQUAL weight. Flag it if the
  plan defaulted to the smaller one just because it's smaller, with no case made on
  the goal.

  **fix / refactor** — a single path is correct BY DESIGN (a bug has one root-cause
  fix; a refactor has one target structure). Do NOT flag the absence of a second
  alternative, a missing "ideal architecture" pole, or a single-entry `## Approaches
  Considered` — that is what /plan prescribes, not a defect. Judge instead that the
  ONE path is the right one: is it the root-cause fix and not a symptom patch (fix),
  or a structure-only target with behaviour preserved (refactor)? Flag ONLY if a
  genuinely cheaper/safer alternative was overlooked, and then cite it concretely.

- [ ] **⑤ Consistency** — Do the 12 plan sections describe one coherent plan?
  Cross-check ONLY sections that exist at plan-review time (Implementation Tasks /
  Failure Modes are written later by eng-review — not yet present here, do not chase
  them). Quote both sides of any contradiction. Check: Problem says X is the root
  cause, but Recommended Approach solves Y. Check: the goal in Problem Statement
  describes behaviour the Approach does not produce. Check: Recommended Approach
  reaches past a stated Constraint or the Narrowest Wedge (silent scope broadening).
  Check: a dependency the Approach relies on is missing from `## Dependencies`, or a
  listed dependency no approach uses.

- [ ] **⑥ Wording** — Can every promise be verified? "Make it faster" is not
  verifiable. "From 2 hours to 5 minutes" is (IEEE 29148 standard).
  Quote any unverifiable promise. Check every goal and premise in plan.md: does it
  name a specific, measurable outcome? Check every "should" / "must" /
  "will" statement in the Approach: can someone who didn't write the plan
  determine whether it was achieved? Verifiability is binary — a statement
  either names a measurable outcome or it doesn't.

- [ ] **⑦ Completeness** — Does the plan account for the unhappy paths, or only the happy one?
  A plan that handles only the success case is incomplete (IEEE 830: a spec must respond to all
  realizable input classes, including invalid inputs). Walk the plan and check whether it addresses:
  - **invalid / malformed input** — empty, out-of-range, wrong-type, missing fields
  - **failure paths** — the thing it depends on is down / errors / times out
  - **boundary cases** — zero items, one item, the maximum, concurrent access
  For each gap, quote the plan section that should have covered it and name what is missing.
  **Boundary with ③ Scope:** this dimension flags only cases the plan never mentions (a real
  omission). A case the plan *explicitly* declares out of scope ("this round does not handle X")
  is a scope decision — that belongs to ③, do NOT double-report it here.

### Evidence rule

- Every finding MUST quote the specific sentence from plan.md that triggered it.
- "Looks fine" / "Seems reasonable" is NOT a finding — it is a skipped
  evaluation. If you cannot articulate what is wrong AND cite the plan text,
  do not log a finding.
- For Direction findings: the plan sentence PLUS the counter-evidence (code
  path, doc URL, data point) that contradicts or strengthens it.
- Confidence < 5 → suppress to appendix only. These are hunches, not findings.
- Confidence ≥ 7 → gate on severity: HIGH severity + confidence ≥ 7 = FAIL.
- If you find yourself wanting to write a finding without a plan quote, stop —
  you are reviewing your own inference, not the plan.

### Finding format

`[SEVERITY] (confidence: N/10) <dimension> — <description>`
Quote: "<exact plan.md sentence>"

### Mandatory outputs (regardless of findings)

- **Premise Gate**: confirmed N · revised N · rejected N (from Step 1)
- **Scope negotiation**: proposed N / accepted N / deferred N (from ③ Scope)
- **NOT in scope**: work considered and explicitly deferred, with one-line
  rationale per item.
- **What already exists**: existing work / documents / code that already
  partially solve sub-problems. Cite file paths or artifact names.

---

## Step 2.5 — Web-verify (external evidence)

**Web-verify the approach's maturity and precedent** (software/mixed only; skipped for document projects).

Run BEFORE the second-opinion step (Outside Voice / Adversarial Review) so its
findings become ammunition for the challenge:
1. Privacy gate (ask first): "Search with generalized terms only — no project name, no
   internal identifiers?" Decline → skip, mark 🟡 "web-verify skipped — privacy".
2. One targeted search (native WebSearch), at most one: "<generalized approach> best practice 2026" / "<approach> known issues / pitfalls".
   The question to answer: Is this a mature, current way to do it, or a dated / fringe / made-up one? Does anyone do it this way? Is there a now-standard alternative the plan ignored?
3. Found precedent / counter-evidence → record it as a finding WITH its source URL.
4. Found NOTHING → that is itself a signal: mark 🟡 "no precedent found — possibly novel
   or niche; flag for the user to confirm it is intended, not a guess".
5. Search fails / WebSearch unavailable / internal-only system with no public prior art →
   degrade, mark 🟡 "web-verify unavailable", do NOT block.

For claims that the plan presents as industry fact ("the standard approach is X,"
"everyone uses Y," "Z is the best practice"), verify against external sources:

1. Search for the claim. Use web search to find authoritative sources (official
   docs, RFCs, postmortems, widely-cited engineering blogs).
2. If the claim is confirmed: cite the source and mark it as Layer 1
   (established convention) or Layer 2 (emerging practice).
3. If the claim is contradicted: flag as a Direction or Premises finding.
   "Plan claims X is standard, but industry evidence shows Y is now dominant."
4. If no authoritative source exists: mark as Layer 3 (first-principles
   inference). The claim is not wrong, but it carries no external weight.

Fold any precedent or counter-evidence into the Direction, Premises, and
Alternatives findings before writing the verdict (e.g. "industry now uses X —
plan chose dated Y without rationale").

---

## Confidence Calibration

Every finding MUST include a confidence score (1-10):

| Score | Display rule |
|-------|-------------|
| 9-10  | Show normally — verified by reading specific code |
| 7-8   | Show normally — high confidence pattern match |
| 5-6   | Show with caveat: "Medium confidence, verify this is actually an issue" |
| 3-4   | Suppress from main report. Include in appendix only. |
| 1-2   | Only report if severity would be P0. |

### Pre-emit verification gate

Before any finding is promoted to the report:
1. Quote the specific source line that motivates the finding. For code reviews:
   file:line + verbatim code. For plan reviews: plan.md section + verbatim
   sentence (e.g. plan.md:Premises L3).
2. If you cannot quote the motivating line(s), the finding is unverified. Force its confidence to 4-5
   (suppressed from main report, goes to appendix only).
3. Do not work around this by inventing speculative confidence 7+.

### Finding format

`[SEVERITY] (confidence: N/10) <source:line> — description`

Code-review example:
`[P1] (confidence: 9/10) src/auth/login.ts:42 — SQL injection via string interpolation`

Plan-review example:
`[HIGH] (confidence: 8/10) plan.md:Premises L3 — unverified claim`

**Outside Voice runs BEFORE the Verdict Gate in this skill** (the
text below says "After the review sections" — for plan-review it runs
between Step 2 and Step 3 so its findings feed the verdict).

## Outside Voice — Independent Challenge

After the review sections are complete, run ONE independent challenge from a different
context. This is the second pair of eyes on the whole plan — not a re-run of the sections.
Never block on unavailability.

**Which voice runs (pick ONE):**
`bun ${CLAUDE_PLUGIN_ROOT}/bin/codex.ts probe` → exit 0 = Codex available.
- Codex available → run Codex: `<prompt> | bun ${CLAUDE_PLUGIN_ROOT}/bin/codex.ts run review`
  (Bash timeout 300000). Present verbatim under `CODEX SAYS:`. `source = "codex"`.
- Codex unavailable (probe exit != 0, or it errors/times out) → fall back to ONE Claude
  subagent (Agent tool, foreground — NOT run_in_background), fresh context, same prompt.
  Present under `OUTSIDE VOICE (Claude subagent):`. `source = "claude"`.
- Both unavailable → "Outside voice unavailable. Continuing." `source = "unavailable"`.

The challenge prompt: find what the review missed — unstated assumptions that survived,
overcomplexity, feasibility risks taken for granted, missing dependencies, whether this is
even the right thing to build. Be direct, terse, no compliments.

**User Sovereignty.** Outside-voice findings are INFORMATIONAL until the user approves each.
For each point of tension with the review, AskUserQuestion (state your recommendation + why):
- A) Accept the outside voice (apply the change)
- B) Keep the current approach
- C) Investigate further

Cross-context agreement is a strong signal, not permission to auto-apply. The user decides.
No tension → "No tension — the outside voice agrees."

**Persist.** After the challenge, log one machine record so the standalone review leaves a trail:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/journal.ts log <plan-dir> '{"type":"outside-voice","status":"clean|issues_found","source":"codex|claude|unavailable","phase":"plan-review","commit":"<short-sha>"}'`
`status` = clean if the outside voice raised no unresolved finding, else issues_found.
(Run via /autoplan instead → autoplan runs its own dual voices and logs autoplan-voices;
this section is skipped there.)

---

## Step 3 — Verdict Gate

**BLOCKING: You MUST pass this gate before writing the `## REVIEW REPORT`.**
Outside Voice (above) MUST have run or been marked unavailable. EVERY Outside
Voice point MUST be resolved: accepted+folded-into-dimension, rejected with
user risk-acceptance, or investigated to a concrete dimension finding. No
Outside Voice point may remain in "Investigate further" limbo — that IS an
unresolved finding.

- [ ] Outside Voice run or marked unavailable; every Outside Voice point resolved (not in limbo)
- [ ] ALL 7 dimension boxes ticked above → proceed
- [ ] Any box unticked → go back, complete the missing dimension, re-check
- [ ] Premise Gate counted (confirmed + revised + rejected) → proceed
- [ ] Scope negotiation tracked (proposed / accepted / deferred) → proceed
- [ ] Completeness walked (invalid input / failure paths / boundary cases) → proceed
- [ ] 0 findings across all dimensions (incl. Outside Voice findings folded in) → verdict = **PASS**
- [ ] Any finding with confidence ≥ 7 AND severity = HIGH → verdict = **FAIL** (check this BEFORE PASS_WITH_CONCERNS)
- [ ] Findings exist, none meeting FAIL criteria, all with confidence ≥ 5 → verdict = **PASS_WITH_CONCERNS**
- [ ] Confidence < 5 findings properly suppressed to appendix (not in main report)

If the gate fails: go back to the unchecked dimension, evaluate it, return here.
Max 2 retries. After 2 retries with unresolved gaps → FAIL with note "dimension(s)
unevaluated".

### Anti-shortcut clause

**The `## REVIEW REPORT` is the OUTPUT of the interactive review, not a substitute
for it.** Writing every finding into one plan write without firing AskUserQuestion
is the precise failure mode this gate prevents — the model explored, found issues,
and dumped them into a deliverable rather than walking the user through them.
If you have ANY non-trivial finding in any dimension, the path from finding to
verdict goes THROUGH AskUserQuestion. Zero findings in every dimension is the
only path to verdict that bypasses AskUserQuestion. If you find yourself wanting
to write the `## REVIEW REPORT` with findings before asking, stop and call
AskUserQuestion now — recognize the pattern.

## Step 4 — Write findings to plan.md

### 4.1 Delete old REVIEW REPORT

**Read plan.md** in full. Search for `## REVIEW REPORT`. If found, delete it.

### 4.2 Edit plan body sections directly

The plan-review's substance is direction/scope/premise work. Edit the plan body
sections directly when findings demand a change (e.g. revise a premise, add a
constraint, narrow the wedge). This is what "plan.md is the living design doc"
means — reviews edit it in place.

### 4.3 Write `## REVIEW REPORT` (thin status table)

Append at the END of plan.md:

```markdown
## REVIEW REPORT

| Review | Status | Findings |
|--------|--------|----------|
| Plan Review | PASS | 0 |

VERDICT: PASS | PASS_WITH_CONCERNS | FAIL
SCOPE: proposed N · accepted N · deferred N

NO UNRESOLVED DECISIONS
```

The one-line `SCOPE:` summary captures the negotiation counts (proposed/accepted/
deferred) — thin reference data, kept inside the status table, NOT a `###` subsection.
Deep substance (premises revised, constraints added, wedge narrowed) was edited
directly into the plan body in step 4.2.

### 4.4 Verify + log

- **Verify.** Read plan.md. Confirm `## REVIEW REPORT` is the last `## ` heading.
- **Log the journal record** (see Persist decision below).

---

### Persist decision

After the REVIEW REPORT is written to plan.md, log the machine record (the journal.jsonl
counterpart; downstream gates read this, not the human-readable REPORT):

`bun ${CLAUDE_PLUGIN_ROOT}/bin/journal.ts log <plan-dir> '<json>'`

The JSON record:
- `type` = plan-review | eng-review | review
  - `autoplan` is NOT a log type. /autoplan writes child review records with `via:"autoplan"`.
- `status` = clean (no blocking findings) | issues_found (blocking findings remain)
- **Always include these fields** (used by phase-gate and staleness detection):
  - `commit` — current HEAD short sha (`git rev-parse --short HEAD`). Phase-gate compares
    this against plan.md's current HEAD to detect stale reviews.
  - `via` — `"standalone"` when run standalone; `"autoplan"` when dispatched by /autoplan.
    Downstream gates use this to show the review source.
- **eng-review MUST also include `substance_hash`** — the plan's substance fingerprint at review time:
  `substance_hash=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/plan.ts substance-hash <plan-dir>/plan.md)`. /implement
  re-hashes the plan at build time and compares; a mismatch means the plan was edited after this
  eng-review (stale review → implement BLOCKs). Omitting it disables stale-plan detection. Compute
  it AFTER all plan.md edits for this review are written (so it fingerprints the reviewed state).
- Optional, mirroring the REVIEW REPORT so the jsonl is a full machine counterpart:
  - `issues_found` (number), `critical_gaps` (number), `unresolved` (number)
  - `findings` (array of per-finding action records for cross-review dedup):
    - `fingerprint` = stable `path:line:category` (code findings) or `plan.md:<section>:<dimension>` (plan-level findings)
    - `action` = skipped | fixed | auto-fixed
    - `file` = repo-relative file path or plan.md section name
  - `risk_accepted` (object; present only when the user knowingly accepted a specific technical
    finding instead of fixing it): `{by, reason, mitigations}`. The `status` stays
    `issues_found` (the finding is real and unresolved); this block records that it proceeds
    under protest, so downstream sees an accepted risk, not a clean pass.
  - Review-specific (for `type:"review"` only; dashboard and cross-review-dedup consume these):
    - `critical` (number), `informational` (number), `quality_score` (number)
    - `checklists` (object of `name → {dispatched:bool, findings?:number, critical?:number, informational?:number}`)

Examples:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/journal.ts log <plan-dir> '{"type":"plan-review","status":"clean","issues_found":0,"via":"standalone","commit":"a1b2c3d"}'`
`bun ${CLAUDE_PLUGIN_ROOT}/bin/journal.ts log <plan-dir> '{"type":"eng-review","status":"clean","issues_found":3,"critical_gaps":0,"via":"autoplan","commit":"a1b2c3d","substance_hash":"6dae5c1843b8224f"}'`
`bun ${CLAUDE_PLUGIN_ROOT}/bin/journal.ts log <plan-dir> '{"type":"review","status":"issues_found","issues_found":1,"via":"standalone","commit":"a1b2c3d","findings":[{"fingerprint":"src/app.ts:42:correctness","action":"skipped","file":"src/app.ts"}]}'`

Decide `status` directly from the findings — there is NO PASS/FAIL verdict enum to map. The
REVIEW REPORT's human "VERDICT:" line is prose for readers; this jsonl `status` is the machine truth.

MUST retry once if the log command fails. Still failing after retry → STOP and tell the user the
verdict is NOT recorded. Downstream skills read this ledger record (not the REVIEW REPORT) to decide
whether the review ran — an unlogged verdict means scenarios/implement would proceed as if this
review never happened. The REPORT alone does not close it; surface the failure loudly.

## Completion

- Findings presented to user via AskUserQuestion → verdict assigned → plan.md
  `## REVIEW REPORT` written (delete-old-write-new).
- Dispatched by /autoplan: just return; autoplan handles the unified REPORT.

## Next Steps (suggest + stop — never auto-invoke)

Before presenting, read the output preference:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/config.ts get explain_level` → `default` | `terse`
(terse = trim the prose to the bare options).

Present the matching options via AskUserQuestion, then STOP and let the user pick.
Do NOT run the next skill yourself.

This applies only when the user ran plan-review STANDALONE. When /autoplan dispatched
you, it owns the hand-off — just write your findings to plan.md and return.

Standalone, by latest Verdict:
- **FAIL** → 1) Fix the problem in plan.md directly, then re-run this review.
- **PASS** → 1) /eng-review — add the technical review (recommended)
  2) /autoplan — complete + summarize reviews
  3) /scenarios — write the behaviour spec
  4) Re-review if still unsure.

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/learnings.ts log <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
