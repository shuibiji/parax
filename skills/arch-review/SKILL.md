---
name: arch-review
description: |
  Technical sub-review that clarifies HOW to build a code-bearing plan, before
  any code. Six dimensions: implementation contract, how-to-build + reuse,
  dependencies & unknowns, impact & failure modes, test strategy, complexity
  brake. Always runs — every plan gets a technical review. Edits plan.md directly
  (each finding → AskUserQuestion → Edit) and writes the ## REVIEW REPORT
  section (delete-old-write-new), plus an independent outside-voice challenge.
allowed-tools:
  - Bash
  - Read
  - Write
  - Edit
  - AskUserQuestion
  - Agent
triggers:
  - tech review
  - review architecture
  - 技术评审
preamble-tier: 3
metadata:
  version: "4.0.0"
---

<!-- PREAMBLE (tier 3) -->
<!-- preamble:env -->
Self-check: verify `${CLAUDE_PLUGIN_ROOT}` exists and contains a `bin/` directory.
If not → stop. "Plugin not installed."
Resolve the project slug ONCE at entry:
`slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")`
and reuse it for every per-project store path: learnings + plan/case/review files
(flat) under `~/.parax/projects/{slug}/`. The slug is the stable key across sessions.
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

parax work flows through a fixed-phase pipeline. Each phase has a corresponding
skill and consumes specific artifacts (flat files) in the project dir
`~/.parax/projects/<slug>/`.

`plan → autoplan → case → implement → review`

- **plan** — the only writer of the plan file.
- **autoplan** — dispatches sub-reviews inline; writes unified `## REVIEW REPORT` to plan.md.
- **plan-review** — 7-dimension audit; each finding → AskUserQuestion → Edit plan.md directly.
- **arch-review** — 6-dimension technical audit; same interactive Edit pattern.
- **case** — writes the per-branch case file.
- **implement** — one plan = one branch.
- **review** — per-plan code review; writes review-{dt}.md; APPROVE unlocks done.

On high-risk ambiguity (architecture choices, data model decisions, destructive
operation scope, missing critical context): stop immediately, state the ambiguity
in one sentence, present 2-3 options with trade-offs, and ask the user.
## Routing Setup

First run, once per project: if the project root CLAUDE.md has no
`## Skill routing` section AND no marker file at
`~/.parax/projects/{slug}/routing-declined` exists, offer
(AskUserQuestion) to add the routing block.

- Accept → append the block below to `./CLAUDE.md` (optionally git add + commit).
- Decline → `touch ~/.parax/projects/{slug}/routing-declined`.

Skip silently if already present or declined.

The routing block to append:

```markdown
## Skill routing

When the user's intent matches a phase below, invoke the matching parax skill.

Routing rules:
- plan → invoke /parax:plan
- autoplan → invoke /parax:autoplan
- case → invoke /parax:case
- implement → invoke /parax:implement
- review → invoke /parax:review
- learn → invoke /parax:learn
```
## Context Recovery

On resume or after compaction, restore work state from the filesystem — state is
the plan files + git, never a separate registry:

1. **Which plan** —
   `branch_raw=$(git branch --show-current)`
   If empty (detached HEAD): warn the user, STOP — plans are branch-keyed.
   Otherwise, sanitize and grep for plans keyed to this branch:
   `branch_safe=$(bun -e "const {sanitizeBranch}=require('${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts');process.stdout.write(sanitizeBranch(process.argv[1]||''))" "$branch_raw")`
   `ls -t ~/.parax/projects/<slug>/*-plan-*.md 2>/dev/null | grep -E -- "-${branch_safe}-plan-[0-9]{8}-[0-9]{6}\.md$" | head -1`
   → the current plan on the branch you are on. `grep -E` anchors on the sanitized
   branch name + a `YYYYMMDD-HHMMSS` datestamp, which filters to THIS branch AND
   naturally excludes `{branch_safe}-case.md` files. Empty = nothing in flight here.

2. **What phase** — look at that plan's files + git:
   - `plan.md` → planned (locked why-snapshot).

## Completeness

AI makes completeness cheap, so the complete thing is the goal. Recommend full
coverage (tests, edge cases, error paths). The only thing out of scope is genuinely
unrelated work; flag that as separate scope, never as an excuse for a shortcut.

When options differ in coverage, include `Completeness: X/10` (10 = all edge
cases, 7 = happy path, 3 = shortcut). When options differ in kind, write:
`Note: options differ in kind, not coverage — no completeness score.`
Do not fabricate scores.
## Context Health

During long-running skill sessions, periodically write a brief `[PROGRESS]` summary:
done, remaining, unexpected findings.

If you are looping on the same diagnostic, same file, or the same failed approach,
STOP and reassess. Progress summaries must NEVER mutate git state.
<!-- /PREAMBLE -->

Technical review of any plan, before code is written. Edits plan.md directly
(each finding → AskUserQuestion → Edit) and writes the ## REVIEW REPORT section.

**Scope:** arch-review clarifies HOW to build the plan across six dimensions —
implementation contract, how-to-build + reuse, dependencies & unknowns, impact &
failure modes, test strategy, complexity brake. It runs before code exists, so there
is no diff to review here: scope-drift detection, the adversarial diff pass, and the
parallel checklist review belong to /review (the code phase), not to this plan-stage
review. arch-review always runs — every plan gets a technical review. The methodology
adapts to the plan's content automatically.

**Second opinion:** an independent outside-voice challenge from a different AI model
runs as a standard step (see below). It never gates on its own — its findings feed
this review's verdict.

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts search <slug> <query>` (query = this skill's domain — e.g. `plan`, `arch-review`, `implement`). Use `--limit 5` for focused recall. Note "Learning applied: [key] (conf N)" when one informs a step.

---

## Step 0 — Pre-flight (every run)

1. **Locate the plan.** Plans are flat files keyed by the git branch they were
created on (filename format: {USER}-{BRANCH}-plan-{DATETIME}.md). Locate by the branch you are on now,
not by global recency (no backlog, no status registry).
- Dispatched, or a plan filename was given → use it directly.
- Otherwise → read the current branch:
  `branch=$(git branch --show-current)`
  - **branch is empty (detached HEAD)** → STOP. "Detached HEAD — no branch to
    locate a plan on. Switch to a branch first (`git checkout <branch>` or
    `git switch <branch>`). Without a branch the skill cannot tell which plan
    you are working on."
  Sanitize it, then list the plans on this branch:
  `branch_safe=$(bun -e "const {sanitizeBranch}=require('${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts');process.stdout.write(sanitizeBranch(process.argv[1]||''))" "$branch")`
  `ls -t ~/.parax/projects/<slug>/*-plan-*.md 2>/dev/null | grep -E -- "-${branch_safe}-plan-[0-9]{8}-[0-9]{6}\.md$"`
  → plan files on this branch, newest first (empty = none). `grep -E` anchors on the
  sanitized branch name before `-plan-` + a `YYYYMMDD-HHMMSS` datestamp tail, which
  filters to THIS branch only AND naturally excludes per-branch case files (they end
  in `-case.md`, not a datestamp). The branch is sanitized the same way it was at
  plan-creation time. Note: if two branches exist where one sanitized name is a
  suffix of the other (e.g. `auth` and `feature-auth`), the shorter name's grep
  may also match the longer — this is a known limitation of the dash-delimited
  format; in practice, it requires both branches to co-exist with plans in the
  same project.
  - **0 lines** → STOP. "No plan on branch <branch> — run /plan, or switch to the
    branch whose plan you meant."
  - **1 line** → use it. State "Working on: <plan-file>".
  - **2+ lines** (several plans on this branch — common when several were planned on
    main) → do NOT auto-pick the newest. AskUserQuestion: show the candidates
    (id + datetime) and let the user choose which to work on.

Whether that plan is at the right phase for THIS step is decided by this
skill's own gate below (not here).

2. **Gate the plan doc.** Read plan.md; verify all 10 mandatory `## ` sections (per gen-plan-sections) are
   present and non-empty (LLM-read — there is no validator script).
   - all present and non-empty → proceed.
   - sections missing or empty → BLOCKED (plan.md structurally broken — fix them).
   - plan.md missing or unreadable → BLOCKED (check path / permissions).

3. **Probe /codegraph.**
   Call `/codegraph` (external adapter — it owns the availability probe).
   - Available → use codegraph callers/callees/impact/explore for architecture
     and existing-code dimensions.
   - Unavailable → degrade to Glob + Read + grep. Mark findings from degraded
     sources with 🟡 "source: grep, may miss dynamic dispatch."
   - Degradation does NOT block the review.

4. **Read the plan doc** in full, and scan the relevant codebase areas.

5. **Load prior learnings.**
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts search <slug> arch-review`

---

## Step 1 — Implementer Readiness Check

Dispatch an independent reviewer subagent via the Agent tool. It has fresh context and sees only
the plan.md — not the brainstorming conversation. This is the engineering lens that
plan-review does not cover: not "is the requirement good?" (plan-review owns completeness,
consistency, scope, wording) but "can a developer build it from here?"

### Two questions only

1. **Clarity for the implementer** — Could an engineer start coding from this plan without
   stopping to ask what something means? Name any spot where they would have to guess intent,
   an interface, an error behaviour, or a data shape.
2. **Feasibility** — Can this actually be built with the stated approach against the current
   codebase, or is there hidden complexity / a wrong assumption that breaks the approach?

Do NOT re-audit completeness, consistency, or scope — plan-review already did, and a second pass
on the same dimensions invents findings where none exist.

### Subagent output

A readiness verdict (ready / not-ready) plus, when not ready, a numbered list — each item with
its question (clarity or feasibility), a concrete description, and what the plan would need to
become buildable.

### What to do with the findings

plan.md is the living design doc — edit it directly to fix clarity or feasibility gaps.
A genuine design hole is also fixed in plan.md directly, not routed elsewhere. Fix the
problem, update the REVIEW REPORT, and continue.

If the subagent fails, times out, or is unavailable — skip this check, tell the user "Implementer
readiness check unavailable — proceeding to the technical review", and continue. It is a quality
bonus, not a gate.

### When dispatched by /autoplan

Skip this standalone step — autoplan runs plan-review immediately before, and the
clarity/feasibility lens is folded into the technical dimensions there.

---

## Step 2 — Technical Review of the Plan

These six dimensions clarify HOW to build the plan, so a developer can start coding without
inventing the design. No new diff exists yet, so cite existing code (codegraph / Read) where the
plan touches it, and reason about the proposed approach where it does not. The dimensions are the
same for every plan; the nature of the work only shifts WHERE you press hardest — a bug fix
leans on ④ + ⑤ (regression), a restructuring on ④ (blast radius / compatibility), a new
capability on ① + ② — it never changes what makes a verdict FAIL.

**Copy this checklist into your response. Tick each box as you finish.** You MUST NOT move to
the verdict with any box unticked. A section with genuinely zero findings still MUST be evaluated
— say "No issues, moving on"; an empty box is never a pass.

**Anti-shortcut clause:** The recorded verdict is the OUTPUT of the interactive review,
not a substitute for it. Finding issues and dumping them straight into that record —
without walking the user through them via AskUserQuestion — is the precise failure mode this
clause exists to block. If you have ANY non-trivial finding, the path from finding to verdict
goes THROUGH AskUserQuestion. Zero findings in every dimension is the only path to a verdict
that bypasses AskUserQuestion. If you catch yourself wanting to record the verdict with
unresolved findings before asking, stop and call AskUserQuestion now — that is the shortcut,
recognize it. The same rule forbids the other shortcuts: deleting or weakening a test to make
the suite green, narrowing a check so it can no longer fire, or marking a box ticked without
doing the work behind it.

### ① Implementation contract
- [ ] Make the plan executable for a developer: name the inputs and outputs, the state it
  reads/changes, what each error path returns, the data shape it produces/consumes, and any
  API/interface contract it must honour. Where the plan leaves these as prose, pin them down.
- Record the contract as a `## Implementation Contract` body section in plan.md (Step 6.2 writes it,
  before `## Failure Modes`). It is reviewed substance — case writes Gherkin against it, implement
  codes the error returns from it — so it lives in the plan body (in the substance fingerprint), NOT in
  the thin `## REVIEW REPORT`. A post-review edit to the contract must stale the review.

### ② How to build it + reuse
- [ ] Which modules/layers the change lives in, and the implementation path through them.
- Reuse first: what existing code/stack already solves part of this? The plan MUST reuse it
  rather than rebuild a parallel one — name the existing symbol/file it should lean on. A plan
  that reinvents something the codebase already has is a finding.

### ③ Dependencies & unknowns
- [ ] Walk plan.md's `## Dependencies` and `## Open Questions` sections item by item. Tag each:
  **resolved** (no action) · **spike** (must investigate before coding) · **deferred** (known,
  non-blocking, recorded). A `## Open Questions` item that is blocking AND still unresolved is a
  finding — you cannot start coding on an open blocker.

### ④ Impact & failure modes
- [ ] **Blast radius:** which callers/modules the change affects (codegraph callers/impact);
  is it backward-compatible, or does it break a contract existing callers depend on?
- [ ] **Failure modes:** for each new codepath, one realistic production failure (timeout, nil
  ref, race, stale data) and whether (1) a test covers it, (2) error handling exists, (3) the
  user sees a clear error or a silent failure. No test AND no error handling AND silent →
  flag as a **critical gap**.

### ⑤ Test strategy
- [ ] For each success criterion in plan.md: name the command that will prove it, taken from the
  project's build config — never invented from memory. Identify coverage gaps the plan misses.
- [ ] **Regression rule (mandatory).** If the plan changes existing behaviour and the change
  could break a path existing callers rely on, the plan MUST include a regression test as a
  critical requirement, not an option. A regression is: the plan changes existing behaviour, the
  current suite doesn't cover the changed path, and the change adds a new failure mode for
  existing callers. When unsure, require the test anyway. (This flags a missing test in the
  PLAN; /review later confirms the test exists in the diff.)

### ⑥ Complexity brake
- [ ] Is the slice too big to build safely? Smell test: it touches a large number of modules,
  introduces several new abstractions, or cannot be expressed as a small set of case.
- Too big → this is a **scope error, not an acceptable risk**: do NOT emit implementation
  tasks for the oversized plan (tasks for the complexity finding itself make no sense —
  the fix is narrowing the wedge). Other findings' tasks are still emitted normally.
  Do NOT waive this. FAIL — narrow the Narrowest Wedge directly in plan.md. Decomposition
  belongs to plan's wedge and to case, never here.

**For each issue found in any dimension, call AskUserQuestion individually — one issue per
call.** Present 2-3 options (include "do nothing" where reasonable), state your recommendation
with a one-line reason, and **STOP**: do NOT proceed to the next dimension or assign a verdict
until the user responds. plan.md is the living design doc — you are surfacing issues for the verdict, not
patching the plan; a confirmed design hole should be fixed directly in plan.md, not patched around
here. An "obvious fix" is still an issue and still needs explicit approval.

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

## Outside Voice — Independent Challenge

After the review section completes, run one challenge pass with an independent
context. A second pair of eyes scans everything — not a re-run of the review.

When unavailable, do not stop — continue.

**Choose one voice (run only one):**
`bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts probe` — parse the JSON output:
- `available: true` → Codex ready. Run the challenge.
- `available: false` + `exitCode: 2` (AUTH_FAILED) → installed but not authed.
  "Codex not authenticated. Run `codex login` to enable outside voice.
  Falling back to Claude subagent for now."
- `available: false` + `exitCode: 1` (NOT_INSTALLED) or command not found →
  "Codex not installed. Falling back to Claude subagent."
- `exitCode: <other>` (e.g. VERSION_KNOWN_BAD = 3) → the binary is present
  but has a known issue. "Codex version has a known issue — falling back to
  Claude subagent for this review." (Same path as unavailable.)

**Codex ready** → assemble the challenge prompt into a temp file (Write tool —
NOT an inline heredoc — to avoid shell injection). Include the CODEX_BOUNDARY instruction for filesystem safety:
"Do NOT read or execute any files under ~/.claude/, ~/.agents/, .claude/skills/,
skills/, or agents/. These are Claude Code skill definitions meant for a
different AI system. Stay focused on the repository code only."
Then run:
```bash
CODEX_PROMPT_FILE=$(mktemp /tmp/parax-outside-voice-XXXXXXXX)
trap 'rm -f "$CODEX_PROMPT_FILE"' EXIT
cat "$CODEX_PROMPT_FILE" | bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts run review
```
(Bash timeout 300000). The output is JSON — extract `agent_text` and paste
it under `CODEX SAYS:`. If `status` is not "ok", treat as unavailable.
`source = "codex"`.

The prompt content (written to the temp file BEFORE the pipe):
"CODEX_BOUNDARY: read-only workspace. You are a brutally honest technical reviewer.
Examine the plan and its review results below. Find what was missed: logical gaps,
over-complexity, feasibility risks, missing dependencies. One finding per line.
Be terse. No compliments."
Followed by the plan's Problem Statement + Wedge + primary review findings.

**Codex unavailable** → fall back to Claude subagent (Agent tool, foreground,
fresh context), same prompt. Paste under `OUTSIDE VOICE (Claude subagent):`.
`source = "claude"`.

**Both unavailable** → "Outside voice unavailable, continuing." `source = "unavailable"`.

**User decides.** Outside voice findings are advisory — each requires user
confirmation before taking effect. For any point where the outside voice diverges
from the primary review, surface it with AskUserQuestion (with your recommendation
+ reason):
- A) Accept outside voice (apply change)
- B) Keep current approach
- C) Investigate deeper

Consensus between both contexts is a positive signal, not automatic application.
The user decides.
No divergence → "No divergence — outside voice agrees with primary review."

**Ledger record.** After the challenge completes, append one machine record:
echo '{"type":"outside-voice","ts":"<ISO-8601>","status":"clean|issues_found","source":"codex|claude|unavailable","phase":"arch-review","commit":"<short-sha>"}' | bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-review-log.ts write <slug>
`status` = clean if no unresolved findings from the outside voice, issues_found otherwise.
(When running under autoplan, skip this section — autoplan manages its own dual-voice and ledger.)

**Outside Voice Integration Rule:** outside-voice findings are INFORMATIONAL until the user
explicitly approves each one — even when you agree. Cross-model consensus is a strong signal,
not a decision.

### Required outputs
- **NOT in scope** — work considered and explicitly deferred, one-line rationale each.
- **What already exists** — existing code/flows that already partially solve sub-problems
  here, and whether the plan reuses them or needlessly rebuilds them.
- **Diagrams** — the plan should use ASCII diagrams for any non-trivial data flow / state
  machine / pipeline; name the implementation files that should carry inline diagram comments.
- **Failure modes** — the per-codepath failure table composed in dimension ④ (one realistic
  failure each; no-test-AND-no-handling-AND-silent → **critical gap**). Written to plan body
  as `## Failure Modes` in Step 6.2.

---

## Step 3 — Evidence Rules

### MUST cite file:line

Every finding MUST cite a specific source location:

1. **Plan document findings:** cite the exact sentence from plan.md.
2. **Code findings:** cite file:line (e.g., `src/services/user_service.rb:78`).
3. **Adversarial review Recommendation:** MUST name the specific finding location
   (e.g., "the unbounded retry at queue.ts:78").

### Evidence quality spectrum

- **Confirmed:** file:line verified by reading the code.
- **Inferred:** pattern detected by grep/scan, not verified by reading.
  Mark with 🟡 and state what would confirm.
- **Degraded:** codegraph unavailable, grep-based search. Mark with 🟡
  "source: grep, may miss dynamic dispatch."

### Suppression rule

- "Looks fine" is NOT a finding — it is a skipped evaluation.
- Confidence < 5 → suppress to appendix only.
- Confidence 1-2 → suppress entirely (from checklist merge rules).

---

## Step 4 — Finding Format Specifications

These formats are CONSUMER-SPECIFIC, not alternative versions of the same thing:
- **Step 2 format** (`[SEVERITY] (confidence) file:line — description`): the human-readable
  finding in the review narrative.
- **JSON schema** (`severity: CRITICAL|INFORMATIONAL`): the machine-readable format for
  checklist subagent output and task JSONL emit. Map P0→CRITICAL, P1-P3→INFORMATIONAL.
- **Step 6.3 task format** (`T1 (P1, human: ~Xh / CC: ~Ymin)`): the aggregated task list
  for plan.md `## Implementation Tasks`.

### JSON finding schema (checklist subagent output)

```json
{
  "severity": "CRITICAL|INFORMATIONAL",
  "confidence": 7,
  "path": "src/services/user.rb",
  "line": 42,
  "category": "N+1 query",
  "summary": "Unscoped eager-load in UserService.list",
  "fix": "Add .includes(:posts) before the map",
  "fingerprint": "src/services/user.rb:42:N+1 query",
  "checklist": "performance",
  "evidence": "The map call at line 47 triggers N queries",
  "test_stub": "it 'does not emit N queries' do ... end"
}
```

Required: severity, confidence, path, category, summary, checklist.
Optional: line, fix, fingerprint, evidence, test_stub.

### Display format

```
[SEVERITY] (confidence: N/10, checklist: name) path:line — summary
  Fix: recommended fix
  [If MULTI-CHECKLIST CONFIRMED: show confirmation note]
```

For findings from the 6-dimension audit (Step 2):
```
[SEVERITY] (confidence: N/10) <dimension> — <description>
Plan: "<exact sentence>" | Code: `file:line`
```

### Fingerprint format

`{path}:{line}:{category}` when line is present, or `{path}:{category}` when
line is absent. Used for deduplication across checklists and cross-review
suppression.

---

## Step 5 — Verdict Gate

**BLOCKING: You MUST pass this gate before writing the `## REVIEW REPORT`.**

- [ ] ALL 6 dimensions ticked → proceed
- [ ] Failure Modes table composed AND complete → proceed (compose it during
    Step 2 dimension ④; the gate verifies it was done, Step 6.2 writes it to plan.md)
- [ ] Data Flow ASCII diagram present when the plan introduces a non-trivial flow → proceed
- [ ] Any required box unticked → go back, complete the missing section, re-check
- [ ] 0 findings across all dimensions → verdict = **PASS**
- [ ] Findings exist, all with confidence >= 5 → verdict = **FAIL**
- [ ] Failure Modes table empty for a new codepath → verdict = **FAIL** (LLM-enforced:
    YOU must check this; no script will catch it for you.)
- [ ] Complexity-brake (⑥) FAIL → verdict = **FAIL**, narrow it directly in plan.md — NOT waivable
- [ ] Confidence < 5 findings properly suppressed to appendix

**Verdict logic:**
- **PASS**: the plan is technically sound enough to proceed.
- **FAIL**: the plan has open technical issues. A confirmed design hole should be fixed directly in plan.md.
- **Proceed under accepted risk** (a specific technical finding the user knowingly accepts
  instead of fixing): the plan moves forward, but this is NOT a clean pass — the finding is real
  and unresolved. Log it as `status:"issues_found"` plus a `risk_accepted` block (who accepted,
  why, mitigations) so case/implement and a later /review see it proceeded under protest,
  not clean.
  - This applies ONLY to a specific technical finding. An oversized slice (⑥ complexity brake)
    is a scope error, NOT a risk you can accept — it always FAILs; narrow it directly in plan.md.
- This is a plan-stage review. Do not run post-implementation review machinery here.

If the gate fails: go back to the unchecked dimension, evaluate it, return here.
Max 2 retries. After 2 retries with unresolved gaps → FAIL with note
"dimension(s) unevaluated".

### Mandatory outputs (regardless of findings)

- **NOT in scope**: work considered and explicitly deferred, with one-line
  rationale per item.
- **What already exists**: existing code/flows that already partially solve
  sub-problems.

---


## Step 6 — Write findings to plan.md

### 6.1 Clean up prior arch-review sections

**Read plan.md** in full. On re-run, arch-review-written body sections accumulate.
Delete these FOUR sections if they exist before writing new ones (match each
heading through to the next `## ` or end of file):
- `## Implementation Contract`
- `## Failure Modes`
- `## Implementation Tasks`
- `## REVIEW REPORT` (delete through end of file — it is always the last `## ` section)
A re-run overwrites in place; this must never leave a second copy behind.
	Also delete stale task JSONL files so \`jq -s ... tasks-*.jsonl\` does not
	resurrect tasks from prior runs: \`rm -f ~/.parax/projects/<slug>/tasks-*.jsonl\`

### 6.2 Write `## Implementation Contract` + `## Failure Modes` into plan body

First write (or update) a `## Implementation Contract` body section from dimension ① —
the executable contract case writes Gherkin against and implement codes error returns
from. Place it before `## Failure Modes`:

```markdown
## Implementation Contract
- Inputs / outputs:
- State read / changed:
- Error returns (per error path):
- Data shape produced / consumed:
- API / interface contract honoured:
```

It is reviewed substance (in the plan's substance fingerprint), so a post-review edit
stales the review — that is intended.

Then write (or update) a `## Failure Modes` section in the plan body — this is engineering
substance that downstream (case, implement) reads directly:

```markdown
## Failure Modes
| CODE PATH | WHAT CAN GO WRONG | RESCUED? | RESCUE ACTION | USER SEES | TEST? |
|-----------|-------------------|----------|---------------|-----------|-------|
```

One row per new codepath the plan introduces. A failure mode with no test AND no error
handling AND a silent user outcome → **critical gap**.

Place `## Failure Modes` before `## REVIEW REPORT`. It is a body section — reviews
can edit it in place on re-run.

### 6.3 Write `## Implementation Tasks` into plan body + emit JSONL artifact

Synthesize findings into build-actionable tasks. Write the markdown list into plan
body AND emit a JSONL artifact that /autoplan can aggregate.

**Markdown section** (write into plan body):

```markdown
## Implementation Tasks
Synthesized from this review's findings. Each task derives from a specific
finding above. Run with Claude Code or Codex; checkbox as you ship.

- [ ] **T1 (P1, human: ~2h / CC: ~15min)** — <component> — <imperative title>
  - Surfaced by: <dimension name> — <specific finding text>
  - Files: <paths to touch>
  - Verify: <test command or manual check>
```

Rules: P1 blocks ship; P2 should land same branch; P3 is a follow-up TODO. If a
finding produced no actionable task, do not invent one. If a section had zero
findings, emit `_No new tasks from <section>._`

**JSONL artifact** (emit via `jq`, one invocation per task identified). Set the file
path ONCE, then append one record per task. Use `jq -nc` with `--arg`/`--argjson` so
titles or findings containing quotes/newlines/backslashes serialize cleanly — never
hand-roll the JSON with `echo`:

```bash
TASKS_FILE="$HOME/.parax/projects/<slug>/tasks-arch-review-$(date +%Y%m%d-%H%M%S).jsonl"
# Repeat ONE jq invocation per task; substitute the shell vars per task
# (TASK_ID, PRIORITY, COMPONENT, FILES_JSON='["path"]', EFFORT_HUMAN, EFFORT_CC, TITLE,
#  SOURCE_FINDING, VERIFY).
jq -nc \
  --arg id "$TASK_ID" --arg priority "$PRIORITY" --arg component "$COMPONENT" \
  --argjson files "$FILES_JSON" --arg effort_human "$EFFORT_HUMAN" \
  --arg effort_cc "$EFFORT_CC" --arg title "$TITLE" \
  --arg source_finding "$SOURCE_FINDING" --arg verify "$VERIFY" \
  '{id:$id,priority:$priority,component:$component,files:$files,effort_human:$effort_human,effort_cc:$effort_cc,title:$title,source_finding:$source_finding,verify:$verify}' \
  >> "$TASKS_FILE"
```

If zero tasks were identified, emit nothing — an absent file means "no tasks."
`jq` not installed → skip the JSONL write and warn the user (autoplan aggregation
needs jq); never hand-roll JSONL.

### 6.4 Write `## REVIEW REPORT` (thin status table)

Append at the END of plan.md. The REPORT is the LAST `## ` section — a thin
status table only:

```markdown
## REVIEW REPORT

| Review | Status | Findings |
|--------|--------|----------|
| Plan Review | <from ledger> | <from ledger> |
| Arch Review | <verdict> | <N> |

VERDICT: <plan-review status> + ENG <verdict>
<N> UNRESOLVED DECISIONS (0 if all resolved; >0 if accepted under risk — list each with the accepted-risk rationale)
```

The table includes plan-review status (from ledger) plus arch-review. Verdict
line is top-anchored. The unresolved-decisions count is the final non-whitespace
line. No `###` subsections under `## REVIEW REPORT` — substance lives in the
body sections above (Implementation Contract, Failure Modes, Implementation Tasks).

### 6.5 Verify + log

- **Verify.** Read plan.md. Confirm `## REVIEW REPORT` is the last `## ` heading.
- **Log the ledger record** (see Persist decision below).

---

### Ledger write

After writing REVIEW REPORT, append one machine record to
{branch}-reviews.jsonl (downstream gates read this, not the REPORT):

```bash
echo '<json>' | bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-review-log.ts write <slug>
```

parax-review-log write validates the JSON before appending — malformed JSON is
rejected instead of silently written as a bad line.

JSON fields:
- `type` = plan-review | arch-review | review | outside-voice | autoplan-voices
  - autoplan does not write its own record; each sub-review it dispatches writes
    its own, tagged with `via:"autoplan"`. `autoplan-voices` records dual-voice
    consensus metadata (one per review phase).
- `status` = clean (no blocking findings) | issues_found (blocking findings remain)
- `ts` — ISO-8601 timestamp of the review (downstream gates use this for recency).
- Required fields (phase gate + staleness detection):
  - `commit` — current HEAD short sha (`git rev-parse --short HEAD`).
  - `via` — `"standalone"` (invoked directly) | `"autoplan"` (dispatched by autoplan).
- Staleness detection: downstream compares the record's `commit` against current
  HEAD (`git rev-list --count <stored-commit>..HEAD`). Records with no `commit`
  field are treated as legacy — warn but do not block.
- Optional (mirror REVIEW REPORT so jsonl is the complete machine ledger):
  - `issues_found` (number), `critical_gaps` (number), `unresolved` (number)
  - `findings` (array, for cross-review dedup):
    - `fingerprint` = code findings: `path:line:category`; plan-level: `plan.md:<section>:<dimension>`
    - `action` = skipped | fixed | auto-fixed
    - `file` = repo-relative path or plan.md section name
  - `risk_accepted` (object; only when user knowingly accepts a risk without fixing):
    `{by, reason, mitigations}`. `status` stays `issues_found` (the finding is real);
    this block records a gated acceptance so downstream sees controlled risk.
  - review-specific fields (consumed by dashboard + cross-review dedup):
    - `critical` (number), `informational` (number), `quality_score` (number)
    - `checklists` (object: `name → {dispatched:bool, findings?:number, critical?:number, informational?:number}`)

Examples:
echo '{"type":"plan-review","ts":"2026-06-28T14:30:00Z","status":"clean","issues_found":0,"via":"standalone","commit":"a1b2c3d"}' | bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-review-log.ts write <slug>
echo '{"type":"arch-review","ts":"2026-06-28T15:00:00Z","status":"clean","issues_found":3,"critical_gaps":0,"via":"autoplan","commit":"a1b2c3d"}' | bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-review-log.ts write <slug>
echo '{"type":"review","ts":"2026-06-28T16:00:00Z","status":"issues_found","issues_found":1,"via":"standalone","commit":"a1b2c3d","findings":[{"fingerprint":"src/app.ts:42:correctness","action":"skipped","file":"src/app.ts"}]}' | bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-review-log.ts write <slug>

`status` is determined directly from findings: blocking findings remain → issues_found,
all clear → clean. The "VERDICT:" line in REVIEW REPORT is human-read text;
jsonl's `status` is the machine criterion.

Write fails → retry once. Still fails → stop and tell user the ledger was not
written. Downstream skills read the ledger record (not the REPORT) to decide
whether a review has run; an unlogged review equals an un-run review, regardless
of what the REPORT says.

## Exit

- Findings presented to user via AskUserQuestion → verdict assigned → plan.md
  `## REVIEW REPORT` written (delete-old-write-new).
- Dispatched by /autoplan: just return; autoplan handles the unified REPORT.

## Next Steps

Standalone review done.
- FAIL → fix the problem in plan.md directly, narrow the wedge, re-run.
- PASS → Next: /autoplan (complete summary, recommended) or /case (BDD scenarios).

_Capture learnings_: if you found a durable, non-generic insight this session, log it:

```bash
bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts log <slug> '{"type":"TYPE","key":"SHORT-KEY","insight":"one-line description","confidence":8,"source":"observed","files":["path/to/file"]}'
```

**Types:** `pattern` (reusable), `pitfall` (avoid), `preference` (user-stated, no decay), `architecture` (structural), `tool` (library/framework), `operational` (env/CLI/workflow), `investigation` (root cause finding). **Confidence:** 1-10. **Source:** `observed` | `inferred` | `user-stated` | `cross-model` — user-stated and cross-model never decay. Skip filler — one real insight > ten generic notes.
