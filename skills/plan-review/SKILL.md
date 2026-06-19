---
name: plan-review
description: |
  Sub-review of a plan doc's approach/premises/scope/alternatives/
  consistency/wording, before building. Always runs (code or not). Writes
  plan-review.md to the plan folder — its own verdict file that
  autoplan reads to build the summary report.
  Use when asked to "review the approach", "critique the plan".
allowed-tools:
  - Bash
  - Read
  - Write
  - AskUserQuestion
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

SF gates work through a fixed-phase pipeline. Each phase has a corresponding
skill and consumes specific artifacts in the plan folder.

`plan → autoplan → scenarios → implement → review`

- **plan** — the only writer of the plan folder + frozen plan.md.
- **autoplan** — dispatches sub-reviews and writes the summary verdict to autoplan.md.
- **scenarios** — writes per-plan behavior scenarios (scenarios.md).
- **implement** — one plan = one branch + commits tagged [<plan-id>].
- **review** — per-plan verdict file (review.md); APPROVE unlocks done.

Gates (phase-gate) enforce artifact presence before each phase. Done stamps
require script-verified evidence, never LLM self-report.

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

1. **Which plan** — `bun ${CLAUDE_PLUGIN_ROOT}/bin/plan.ts current <slug>`
   → the current plan (latest by datetime). Empty = nothing in flight.

2. **What phase** — look at that plan's folder + git:
   - `plan.md` → planned (frozen why-snapshot).
   - an `autoplan-<dt>.md` / `plan-review-<dt>.md` with `VERDICT: PASS` (or PASS_WITH_CONCERNS) → reviewed; /scenarios or /implement ready.
   - `scenarios.md` → behaviour spec written; /implement ready.
   - `[<plan-id>]` commits on the branch (`git log --grep`) → implementation under way.
   - a `review-<dt>.md` file → reviewed and closed (done).
<!-- /PREAMBLE -->

Review the plan doc's approach and write plan-review.md — a verdict file.
Every finding MUST cite a specific sentence from the plan doc. The file is
the authority; autoplan reads it to build the summary table.

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/learnings.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

---

## Step 0 — Pre-flight (every run)

1. **Locate the plan.** Plans are folders under the project; the
current one is simply the latest by datetime (no backlog, no status registry).
- Dispatched, or a plan id was given → use it directly.
- Otherwise → `bun ${CLAUDE_PLUGIN_ROOT}/bin/plan.ts current <slug>`
  → prints the latest plan id (empty = none yet).
  - Empty → STOP. "No plan found — run /plan first."
  - Otherwise → use it. State "Working on: <plan-id>".

Whether that plan is at the right phase for THIS step is decided by this
skill's own gate below (not here).

2. **Gate the plan doc.**
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/plan.ts validate <plan.md> <slug>`
   - exit 0 → proceed.
   - exit ≠ 0 → BLOCKED. Stop. Point back to /plan.

3. **Check the diff scope.** `bun ${CLAUDE_PLUGIN_ROOT}/bin/diff-scope.ts` → `{stacks, scopes, ...}`.
   This gates the code-context step below (probe only when code is in play).
   - scopes has `backend` / `frontend`, or stacks non-empty → code is in play, probe the codebase.
   - Otherwise → skip the codebase probe (no code to inspect).
   - diff-scope errors / empty → default to probe (over-probing is harmless).

4. **Read the plan doc** in full. This is the only artifact under review.

5. **Probe the codebase** (only if `type` is software/mixed; document → skip).
   Use codegraph to check whether the proposed work already exists or is
   half-built — a key input to the Scope dimension. Unavailable → degrade to grep.

6. **Load prior learnings.**
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/learnings.ts search <slug> plan-review`
   └─ Match found → "Prior learning applied: [key] (conf N, date)."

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

- [ ] **② Premises** — Every claim that reads "users need X" or "the system
  must Y" without evidence is an unexamined assumption. Go claim by claim
  through the Problem and Approach sections. For each: is there evidence in the
  plan, or did the author assert it? Score every premise: confirmed / revised /
  rejected (see Step 1 for classification rules). Unstated assumptions that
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

- [ ] **④ Alternatives** — Are the ≥2 approaches genuine alternatives, or is
  one a strawman? Did the plan consider: (a) doing nothing, (b) using an
  existing library/tool, (c) a fundamentally different architecture?
  MUST name each alternative considered and why it was rejected or deferred.
  If every alternative looks like a weaker version of the chosen approach,
  the plan hasn't done real tradeoff analysis. Flag any missing alternative
  category. For each alternative: record whether it was accepted, rejected
  (with reason), or deferred (with criteria for revisiting).

- [ ] **⑤ Consistency** — Do the problem statement and the chosen approach
  describe the same thing? Are there contradictions between sections?
  Quote both sides of any contradiction. Check: Problem says X is the root
  cause, but Approach solves Y. Check: Success Criteria describe behavior
  not produced by the Approach. Check: Implementation Tasks mention files
  or steps not described in Approach. Check: File list contradicts task
  list (file says "modify X" but no task touches X).

- [ ] **⑥ Wording** — Can every promise be verified? "Make it faster" is not
  verifiable. "From 2 hours to 5 minutes" is (IEEE 29148 standard).
  Quote any unverifiable promise. Check every Success Criterion: does it
  name a specific, measurable outcome? Check every "should" / "must" /
  "will" statement in the Approach: can someone who didn't write the plan
  determine whether it was achieved? Verifiability is binary — a statement
  either names a measurable outcome or it doesn't.

- [ ] **⑦ Dream State** — Steelman the plan: ignore today's constraints and build the strongest version of the idea.
  Ignore today's constraints (team size, deadline, existing codebase):
  what does the BEST outcome look like? Steelman the strongest version of
  what this plan is trying to accomplish in 2-3 sentences — treat it
  charitably, make it bigger and bolder than the plan itself does.
  Then measure the gap:
  - What is the distance between the plan's current scope and the dream state?
  - What is the ONE thing the plan could borrow from the dream state at
    marginal cost?
  - What existing open-source project or tool gets 50% of the way to the
    dream state, and what is the 50% they would need to build?
  - If you had one weekend to build the dream state, what would you build
    first? Be specific — tech stack, features, what you would skip.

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

Run BEFORE the adversarial review so its findings become ammunition for the challenge:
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
1. Quote the specific code line (or plan.md sentence) that motivates the finding — file:line + verbatim text.
2. If you cannot quote the motivating line(s), the finding is unverified. Force its confidence to 4-5
   (suppressed from main report, goes to appendix only).
3. Do not work around this by inventing speculative confidence 7+.

### Finding format

`[SEVERITY] (confidence: N/10) file:line — description`

Example:
`[P1] (confidence: 9/10) src/auth/login.ts:42 — SQL injection via string interpolation`
`[P2] (confidence: 5/10) src/api/users.ts:18 — Possible N+1 query, verify with production logs`

### Persist decision

After writing the verdict file, log the machine record (this is what phase-gate reads — the
.md is for humans):

`bun ${CLAUDE_PLUGIN_ROOT}/bin/decisions.ts log <plan-dir> '<json>'`

The JSON record:
- `type` = plan-review | eng-review | review
  - `autoplan` is NOT a log type. /autoplan writes child review records with `via:"autoplan"`.
- `status` = clean (no blocking findings) | issues_found (blocking findings remain) | skipped (not applicable)
- Optional, mirroring the md report so the jsonl is a real machine counterpart of it:
  - `issues_found` (number), `critical_gaps` (number), `unresolved` (number)
  - `commit` (current HEAD short sha — `git rev-parse --short HEAD`, for staleness detection)
  - `via` (who ran it — e.g. "autoplan" when dispatched; omit when run standalone)
  - `findings` (array of per-finding action records for cross-review dedup):
    - `fingerprint` = stable `path:line:category`
    - `action` = skipped | fixed | auto-fixed
    - `file` = repo-relative file path
  - Review-specific (for `type:"review"` only; dashboard and cross-review-dedup consume these):
    - `critical` (number), `informational` (number), `quality_score` (number)
    - `specialists` (object of `name → {dispatched:bool, findings?:number, critical?:number, informational?:number}`)

Examples:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/decisions.ts log <plan-dir> '{"type":"review","status":"clean","issues_found":0,"critical_gaps":0,"commit":"a1b2c3d"}'`
`bun ${CLAUDE_PLUGIN_ROOT}/bin/decisions.ts log <plan-dir> '{"type":"plan-review","status":"clean","issues_found":0,"via":"autoplan","commit":"a1b2c3d"}'`
`bun ${CLAUDE_PLUGIN_ROOT}/bin/decisions.ts log <plan-dir> '{"type":"review","status":"issues_found","issues_found":1,"commit":"a1b2c3d","findings":[{"fingerprint":"src/app.ts:42:correctness","action":"skipped","file":"src/app.ts"}]}'`
`bun ${CLAUDE_PLUGIN_ROOT}/bin/decisions.ts log <plan-dir> '{"type":"review","status":"clean","issues_found":0,"critical":0,"informational":0,"quality_score":9,"specialists":{"testing":{"dispatched":true,"findings":0}},"commit":"a1b2c3d"}'`

Only `skipped` findings are used to suppress future repeats. `fixed` and `auto-fixed` are
logged for auditability but MUST be re-checkable in later reviews.

Decide `status` directly from the findings — there is NO PASS/FAIL verdict enum to map. The
md's human "VERDICT:" line is prose for readers; this jsonl `status` is the machine truth.

MUST retry once if the log command fails. Still failing after retry → note it and continue:
the .md preserves the findings for humans, and a missing log entry makes phase-gate report
"not reviewed" (fail-safe — the gate stays closed).

**Anti-shortcut clause:** The verdict file is the OUTPUT of the interactive review,
not a substitute for it. Finding issues and dumping them straight into the verdict file —
without walking the user through them via AskUserQuestion — is the precise failure mode this
clause exists to block. If you have ANY non-trivial finding, the path from finding to verdict
goes THROUGH AskUserQuestion. Zero findings in every dimension is the only path to a verdict
that bypasses AskUserQuestion. If you catch yourself wanting to write the verdict with
unresolved findings before asking, stop and call AskUserQuestion now — that is the shortcut,
recognize it. The same rule forbids the other shortcuts: deleting or weakening a test to make
the suite green, narrowing a check so it can no longer fire, or marking a box ticked without
doing the work behind it.

## Step 3 — Verdict Gate

**BLOCKING: You MUST pass this gate before writing the verdict file.**

- [ ] ALL 7 dimension boxes ticked above → proceed
- [ ] Any box unticked → go back, complete the missing dimension, re-check
- [ ] Premise Gate counted (confirmed + revised + rejected) → proceed
- [ ] Scope negotiation tracked (proposed / accepted / deferred) → proceed
- [ ] Dream State steelman written → proceed
- [ ] 0 findings across all dimensions → verdict = **PASS**
- [ ] Findings exist, all with confidence ≥ 5 → verdict = **PASS_WITH_CONCERNS**
- [ ] Any finding with confidence ≥ 7 AND severity = HIGH → verdict = **FAIL**
- [ ] Confidence < 5 findings properly suppressed to appendix (not in main report)

If the gate fails: go back to the unchecked dimension, evaluate it, return here.
Max 2 retries. After 2 retries with unresolved gaps → FAIL with note "dimension(s)
unevaluated".

### Anti-shortcut clause

**The plan-review file is the OUTPUT of the interactive review, not a substitute
for it.** Writing every finding into one plan write without firing AskUserQuestion
is the precise failure mode this gate prevents — the model explored, found issues,
and dumped them into a deliverable rather than walking the user through them.
If you have ANY non-trivial finding in any dimension, the path from finding to
verdict goes THROUGH AskUserQuestion. Zero findings in every dimension is the
only path to verdict that bypasses AskUserQuestion. If you find yourself wanting
to write a plan-review file with findings before asking, stop and call
AskUserQuestion now — recognize the pattern.

### Mandatory outputs (regardless of findings)

- **NOT in scope**: work considered and explicitly deferred, with one-line
  rationale per item.
- **What already exists**: existing work / documents / code that already
  partially solve sub-problems.

---

## Step 4 — Write the plan-review file

Get the filename: `bun ${CLAUDE_PLUGIN_ROOT}/bin/decisions.ts name plan-review`
→ e.g. `plan-review-20260101-120000.md`.
- name fails → STOP "couldn't mint a review filename." Never hand-pick a
  timestamp — a guessed/duplicate stamp breaks "latest timestamp wins" for
  every downstream reader.
- Write fails (perm/disk) → report it and STOP. Do NOT run the status register
  (Step 7.1): with no artifact on disk you must not claim plan-review ran.

Write your verdict file under THAT name in the plan folder (Write — a fresh
file; plan.md is never touched).
Re-reviews ADD a new timestamped file, never overwrite — the gate reads the
latest.
The `VERDICT:` line MUST be top-anchored (column 0, exactly one in the file).
`NO UNRESOLVED DECISIONS` MUST be the final non-whitespace line — a bolded
variant or trailing prose each FAIL the gate that consumes this file.

```markdown
# Plan Review — <plan-id>

## Review Report
| Review | Status | Findings |
|--------|--------|----------|
| Plan Review | PASS | 0 |
| Plan Review | PASS_WITH_CONCERNS | N |
| Plan Review | FAIL | N |

VERDICT: PASS | PASS_WITH_CONCERNS | FAIL

### Premise Gate
- confirmed N · revised N · rejected N

### Scope Negotiation
- proposed N · accepted N · deferred N

### Dream State
<Steelman — 2-3 sentences of the strongest version of this plan>

Distance from current scope: <gap assessment>
One thing to borrow at marginal cost: <specific recommendation>
50% open-source head start: <tool name> — <what it covers / what remains>
Weekend prototype: <what to build first — tech stack, features, what to skip>

### Findings
| 维度 | plan.md 原句 | 严重度 | 置信度 | 处置 |
|------|----------------|--------|--------|------|

### NOT in scope
- ...

### What already exists
- ...

NO UNRESOLVED DECISIONS
```

The Review Report table has exactly ONE row (this review). The Verdict line is
top-anchored. The Premise Gate counts are from Step 1. The Scope Negotiation
tracks what was proposed, accepted, and deferred through the review. The Dream
State section captures the steelman analysis from dimension ⑦. The Findings
table lists every finding above the confidence threshold, each with the
dimension name, the exact plan doc quote, severity, confidence, and resolution.
`NO UNRESOLVED DECISIONS` is the file's very last line — no trailing content.

---

## Outside Voice — Independent Plan Challenge

After the review sections are complete, run an independent second opinion from a different
AI system. This is a standard step, not an opt-in — two models agreeing on a plan is a
stronger signal than one model's thorough review.

**Preflight:** `bun ${CLAUDE_PLUGIN_ROOT}/bin/codex.ts probe` → exit 0 = Codex available;
exit != 0 = fall back to a Claude subagent (the probe already classified why). Never block.

**Construct the challenge prompt.** Read the plan being reviewed. Then build:

"You are a brutally honest technical reviewer examining a development plan that has already
been through a structured review. Your job is NOT to repeat that review — find what it
missed: logical gaps and unstated assumptions that survived scrutiny, overcomplexity (is
there a fundamentally simpler approach?), feasibility risks taken for granted, missing
dependencies or sequencing issues, and strategic miscalibration (is this the right thing to
build at all?). Be direct. Be terse. No compliments — just the problems.

THE PLAN:
<plan content, truncated to 30KB with a note if longer>"

**If Codex available**, pipe the prompt:
`<prompt> | bun ${CLAUDE_PLUGIN_ROOT}/bin/codex.ts run review`
Set the Bash `timeout` to 300000 (5 min). Present the output verbatim under a
`CODEX SAYS (plan review — outside voice):` header. All errors are non-blocking — auth
failure / timeout / empty response → note it and fall back to the Claude subagent below.

**If Codex unavailable (or it errored)**, dispatch a fresh-context Claude subagent (Agent
tool, 5-min cap) with the same prompt. Present under `OUTSIDE VOICE (Claude subagent):`.
Subagent fails → "Outside voice unavailable. Continuing."

**Cross-model tension.** Note every point where the outside voice disagrees with the review
findings:

```
CROSS-MODEL TENSION:
  [Topic]: Review said X. Outside voice says Y. [Both views, neutrally. State what context
  you might be missing that would change the answer.]
```

**User Sovereignty.** Do NOT auto-incorporate the outside voice's recommendations. For each
substantive tension point, AskUserQuestion (RECOMMENDATION line + completeness scores):
- A) Accept the outside voice (apply this change)
- B) Keep the current approach (reject it)
- C) Investigate further before deciding

Wait for the user. Cross-model agreement is a strong signal, not permission to act — you may
say which argument is more compelling, but MUST NOT apply it without explicit approval. If
the user picks B, the current approach stands — do not re-argue.

If no tension points exist: "No cross-model tension — both reviewers agree." The outside
voice's findings carry into this review's verdict like any other finding.

---

## Completion

- Findings presented to user via AskUserQuestion → verdict assigned → the
  plan-review file written.
- Dispatched by /autoplan: just return; autoplan reads the latest plan-review
  file.

## Next Steps (suggest + stop — never auto-invoke)

Before presenting, read the output preference:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/config.ts get explain_level` → `default` | `terse`
(terse = trim the prose to the bare options).

Read the project type once: `bun ${CLAUDE_PLUGIN_ROOT}/bin/diff-scope.ts`
→ `{type: software|document|mixed, ...}`. Present the matching options via
AskUserQuestion, then STOP and let the user pick. Do NOT run the next skill yourself.

This applies only when the user ran this review STANDALONE. When /autoplan dispatched
you, it owns the hand-off — just write your verdict file and return.

Standalone, by latest Verdict:
- **FAIL** (any type) → 1) Back to /plan (supersede — a new plan that
  replaces this one; the frozen plan.md is never edited) · 2) Re-review.
- **PASS / PASS_WITH_CONCERNS, software / mixed** → 1) /autoplan — complete + summarize
  reviews (recommended) · 2) /eng-review — add the technical review if not run ·
  3) /scenarios — write the spec · 4) Re-review if still unsure.
- **PASS / PASS_WITH_CONCERNS, document** → 1) /implement — produce the deliverable
  (no scenarios) · 2) Re-review · 3) Back to /plan (supersede).

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/learnings.ts log <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
