---
name: implement
description: |
  Implementation phase. Build one reviewed requirement against its
  plan.md (and its case file when present), using TDD. Consumes the
  upstream review substance from the plan.md body sections (\`## Implementation
  Contract\`, \`## Failure Modes\`, \`## Implementation Tasks\`) plus the ledger
  gate — it builds a planned, reviewed requirement, not free-form code from a bare prompt.
  Use when asked to "implement", "build it", "write the code".
allowed-tools:
  - Bash
  - Read
  - Write
  - Edit
  - Agent
  - AskUserQuestion
triggers:
  - implement
  - build it
  - 编码 / 实现
preamble-tier: 3
metadata:
  version: "2.0.0"
---

<!-- PREAMBLE (tier 3) -->
## Preamble (run first)

```bash
if [ ! -d "${CLAUDE_PLUGIN_ROOT}/bin" ]; then
  echo "ERROR: parax plugin not installed. ${CLAUDE_PLUGIN_ROOT}/bin not found."
fi

SLUG=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)" 2>/dev/null || echo "unknown")
echo "SLUG: $SLUG"

mkdir -p ~/.parax/projects/"$SLUG"

HAS_ROUTING="no"
if [ -f CLAUDE.md ] && grep -q "## Skill routing" CLAUDE.md 2>/dev/null; then
  HAS_ROUTING="yes"
fi
ROUTING_DECLINED="false"
if [ -f "$HOME/.parax/projects/$SLUG/routing-declined" ]; then
  ROUTING_DECLINED="true"
fi
echo "HAS_ROUTING: $HAS_ROUTING"
echo "ROUTING_DECLINED: $ROUTING_DECLINED"
_EXPLAIN_LEVEL=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-config.ts get explain_level 2>/dev/null || echo "default")
if [ "$_EXPLAIN_LEVEL" != "default" ] && [ "$_EXPLAIN_LEVEL" != "terse" ]; then _EXPLAIN_LEVEL="default"; fi
echo "EXPLAIN_LEVEL: $_EXPLAIN_LEVEL"

# Project git root: subagents must receive this as their cwd — otherwise they
# inherit the plugin repo as cwd and can't resolve relative paths in the plan.
REPO_ROOT=$(git rev-parse --show-toplevel 2>/dev/null || echo "")
echo "REPO_ROOT: $REPO_ROOT"

_SESSION_KIND=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-session-kind.ts 2>/dev/null || echo "interactive")
case "$_SESSION_KIND" in spawned|headless|interactive) ;; *) _SESSION_KIND="interactive" ;; esac
echo "SESSION_KIND: $_SESSION_KIND"

_REPO_MODE=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-repo-mode.ts "$SLUG" 2>/dev/null || echo "unknown")
echo "REPO_MODE: $_REPO_MODE"

_ACTIVATED=$([ -f ~/.parax/.activated ] && echo "yes" || echo "no")
_FIRST_LOOP_SHOWN=$([ -f ~/.parax/.first-loop-tip-shown ] && echo "yes" || echo "no")
echo "ACTIVATED: $_ACTIVATED"
echo "FIRST_LOOP_SHOWN: $_FIRST_LOOP_SHOWN"
# First-run project detection: run the detector ONLY on the first-ever skill run
# (ACTIVATED=no, interactive) so it stays off the hot path for every run after.
_FIRST_TASK=""
if [ "$_ACTIVATED" = "no" ] && [ "$_SESSION_KIND" != "headless" ]; then
  _FIRST_TASK=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-first-task-detect.ts 2>/dev/null || true)
fi
echo "FIRST_TASK: $_FIRST_TASK"

_UPGRADE_LINE=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-upgrade-check.ts 2>/dev/null || true)
if [ -n "$_UPGRADE_LINE" ]; then echo "$_UPGRADE_LINE"; fi

# Session tracking (concurrent session count)
mkdir -p ~/.parax/sessions
touch ~/.parax/sessions/"$PPID"
```
Preamble bash has verified the plugin and set `$SLUG` (project slug).
Use `$SLUG` for all per-project store paths: `~/.parax/projects/$SLUG/`.
## Voice

Direct product and engineering judgment, compressed for runtime.

- Lead with the point. Say what it does, why it matters, and what changes for the builder.
- Be concrete. Name files, functions, line numbers, commands, outputs, evals, and real numbers.
- Tie technical choices to user outcomes: what the real user sees, loses, waits for, or can now do.
- Be direct about quality. Bugs matter. Edge cases matter. Fix the whole thing, not the demo path.
- Sound like a builder talking to a builder, not a consultant presenting to a client.
- Never corporate, academic, PR, or hype. Avoid filler, throat-clearing, generic optimism, and founder cosplay.
- No em dashes. No AI vocabulary: delve, crucial, robust, comprehensive, nuanced,
  multifaceted, furthermore, moreover, additionally, pivotal, landscape, tapestry,
  underscore, foster, showcase, intricate, vibrant, fundamental, significant.
- The user has context you do not: domain knowledge, timing, relationships, taste.
  Cross-model agreement is a recommendation, not a decision. The user decides.

Good: "auth.ts:47 returns undefined when the session cookie expires. Users hit a white screen. Fix: add a null check and redirect to /login. Two lines."
Bad: "I've identified a potential issue in the authentication flow that may cause problems under certain conditions."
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
## First-run guidance (one-time)

If `ACTIVATED` is `no` (first skill run on this machine) AND the preamble printed a non-empty `FIRST_TASK:` value that is NOT `nongit`: show ONE short, project-specific line mapped from the token, as a heads-up, then CONTINUE with whatever the user actually asked — do NOT halt their task. Map the token: `greenfield` → "Fresh repo — shape it first with `/parax:plan`." `code_node`/`code_python`/`code_rust`/`code_go`/`code_ruby`/`code_ios` → "There's code here — `/parax:plan` to start planning, or `/parax:review` if something's off." `branch_ahead` → "Unshipped work on this branch — `/parax:review`." `dirty_default` → "Uncommitted changes — `/parax:review` before committing." `clean_default` → "Pick one: `/parax:plan`, `/parax:review`, or `/parax:learn`." Then run (best-effort):

```bash
touch ~/.parax/.activated 2>/dev/null || true
```

If `ACTIVATED` is `no` but `FIRST_TASK:` is empty or `nongit` (headless, non-git, or nothing actionable): show nothing, just run `touch ~/.parax/.activated 2>/dev/null || true`.

Else if `ACTIVATED` is `yes` AND `FIRST_LOOP_SHOWN` is `no`: say once as a heads-up (then continue):

> Tip: parax pays off when you complete one loop — **plan → autoplan → case → implement → review**. A common first loop: `/parax:plan` to shape it, then `/parax:autoplan` to lock it, then `/parax:implement`.

Then run `touch ~/.parax/.first-loop-tip-shown 2>/dev/null || true`.

Skip this section if `ACTIVATED` and `FIRST_LOOP_SHOWN` are both `yes`.
## Upgrade check

If `SESSION_KIND` is `spawned` or `headless`, skip this section silently.

If the preamble output shows `JUST_UPGRADED <from> <to>`: print "Running parax v{to} (just updated!)." Do NOT halt the current task.

If the preamble output shows `UPGRADE_AVAILABLE <old> <new>`: inform the user once via AskUserQuestion:

> parax v<new> is available (you have v<old>). Upgrade now?

Options:
- A) Yes, upgrade now (recommended) — runs `npm update -g parax`, writes `JUST_UPGRADED` marker, continues
- B) Remind me tomorrow — writes snooze level 1 (24h)
- C) Remind me in 2 days — writes snooze level 2 (48h)
- D) Remind me in a week — writes snooze level 3+ (7d)

If A: run `npm update -g parax`, write the old version number to `~/.parax/just-upgraded-from`, then tell the user "Upgraded. Restart your Claude Code session for changes to take effect."

If B/C/D: run `echo "<new> <level> $(date +%s)" > ~/.parax/update-snoozed` (use the numeric level: 1/2/3).

After upgrade prompts, continue with the current task — do NOT halt.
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
   - Then branch on `SESSION_KIND` (echoed by the preamble; empty/absent ⇒ `interactive`):
     - `spawned` → auto-choose the recommended option. Never prose, never
       BLOCKED — a spawned sub-agent has no human to read prose.
       For destructive / irreversible choices, do NOT auto-choose. Instead, report the decision
       to the parent session for explicit confirmation.
     - `headless` → `BLOCKED — AskUserQuestion unavailable`; stop and wait
       (no human can answer).
     - `interactive` → **prose fallback** (below).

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

**Continuation — mapping a typed reply back to a brief.** Each brief carries a
stable label (`D<N>`, or `D<N>.k` in a split chain). The user references it
(e.g. "3.2: B"). A bare letter maps to the single most-recent UNANSWERED
brief; if more than one is open (a split chain), do NOT guess — ask which
`D<N>.k` it answers. Never apply a bare letter ambiguously across a chain.

**One-way / destructive confirmations in prose.** When the decision is a one-way
door (irreversible or destructive — delete, force-push, drop, overwrite),
prose is a WEAKER gate than the tool, so make it stronger: require an
explicit typed confirmation (the exact option letter or word), state
plainly what is irreversible, and NEVER proceed on a vague, partial, or
ambiguous reply — re-ask instead. Treat silence or "ok"/"sure" without the
explicit choice as not-yet-confirmed.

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

D-numbering: first question in a skill invocation is `D1`; increment yourself. This is a model-level instruction, not a runtime counter.

ELI10 is always present, in plain English, not function names. Recommendation is ALWAYS present. Keep the `(recommended)` label; AUTO_DECIDE depends on it.

Completeness: use `Completeness: N/10` only when options differ in coverage. 10 = complete, 7 = happy path, 3 = shortcut. If options differ in kind, write: `Note: options differ in kind, not coverage — no completeness score.`

Pros / cons: use ✅ and ❌. Minimum 2 pros and 1 con per option when the choice is real; Minimum 40 characters per bullet. Hard-stop escape for one-way/destructive confirmations: `✅ No cons — this is a hard-stop choice`.

Neutral posture: `Recommendation: <default> — this is a taste call, no strong preference either way`; `(recommended)` STAYS on the default option for AUTO_DECIDE.

Effort both-scales: when an option involves effort, label both human-team and AI time, e.g. `(human: ~2 days / AI: ~15 min)`. Makes AI compression visible at decision time.

Net line closes the tradeoff. Per-skill instructions may add stricter rules.

### Handling 5+ options — split, never drop

AskUserQuestion caps at 4 options. When a decision has 5+ real options, do
NOT drop or merge them. Pick a compliant shape:

- **Batch into ≤4-groups** — for coherent alternatives (e.g. version bumps,
  layout variants). One call, 5th surfaced only if first 4 don't fit.
- **Split per-option** — for independent scope items. Default to this when
  unsure.

Per-option call shape: `D<N>.k` header (e.g. D3.1..D3.5), ELI10 per option,
Recommendation, kind-note (no completeness score — Include/Defer/Cut/Hold are
decision actions), and 4 buckets:
**A) Include**, **B) Defer**, **C) Cut**, **D) Hold** (stop chain, discuss).

After the chain, fire `D<N>.final` to validate the assembled set (reprompt
dependency conflicts) and confirm shipping it. Use `D<N>.revise-<k>` to
revise one option without re-running the chain.

For N>6, fire a `D<N>.0` meta-AskUserQuestion first (proceed / narrow / batch).

question_ids for split chains: `<skill>-split-<option-slug>` (kebab-case ASCII,
≤64 chars, `-2`/`-3` suffix on collision). Split chains are never
AUTO_DECIDE-eligible — the user's option set is sacred.

### Self-check before emitting

Before calling AskUserQuestion, verify:
- [ ] D<N> header present
- [ ] ELI10 paragraph present (stakes line too)
- [ ] Recommendation line present with concrete reason
- [ ] Completeness scored (coverage) OR kind-note present (kind)
- [ ] Every option has ≥2 ✅ and ≥1 ❌, each ≥40 chars (or hard-stop escape)
- [ ] (recommended) label on one option (even for neutral-posture)
- [ ] Net line closes the decision
- [ ] You are calling the tool, not writing prose — unless the documented failure
  fallback applies (then: prose with the mandatory triad — issue ELI10,
  per-choice Completeness, Recommendation + `(recommended)` — and a "reply
  with a letter" instruction, then STOP)
- [ ] Dual-scale effort labels on effort-bearing options (human / AI)
- [ ] Non-ASCII characters (CJK / accents) written directly, NOT \u-escaped
- [ ] If you had 5+ options, you split (or batched into ≤4-groups) — did NOT drop any
- [ ] If you split, you checked dependencies between options before firing the chain
- [ ] If a per-option Hold fires, you stopped the chain immediately (didn't queue)
  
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

If `SESSION_KIND` is `spawned` or `headless`, skip this section silently.

If `HAS_ROUTING` is `no` AND `ROUTING_DECLINED` is `false`:
Check if a CLAUDE.md file exists in the project root. If it does not exist, create it.

Use AskUserQuestion:

> parax works best when your project's CLAUDE.md includes skill routing rules.

Options:
- A) Add routing rules to CLAUDE.md (recommended)
- B) No thanks, I'll invoke skills manually

If A: Append this section to the end of CLAUDE.md:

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

Then commit the change: `git add CLAUDE.md && git commit -m "chore: add parax skill routing rules to CLAUDE.md"`

If B: `touch ~/.parax/projects/$SLUG/routing-declined`

This only happens once per project. Skip if `HAS_ROUTING` is `yes` or `ROUTING_DECLINED` is `true`.
## Completeness

AI makes completeness cheap, so the complete thing is the goal. Recommend full
coverage (tests, edge cases, error paths). The only thing out of scope is genuinely
unrelated work; flag that as separate scope, never as an excuse for a shortcut.

When options differ in coverage, include `Completeness: X/10` (10 = all edge
cases, 7 = happy path, 3 = shortcut). When options differ in kind, write:
`Note: options differ in kind, not coverage — no completeness score.`
Do not fabricate scores.
## Confusion Protocol

For high-stakes ambiguity — architecture choices, data model decisions,
destructive operation scope, missing critical context — STOP. Name the
ambiguity in one sentence, present 2-3 concrete options with their
tradeoffs, and ask the user to decide.

Do NOT use for routine coding or obviously clear changes.
## Writing Style

Applies to AskUserQuestion, user replies, and findings throughout this skill.

- Gloss curated jargon on first use per skill invocation — even if the user
  pasted the term. One short sentence. The canonical term list for this repo:
  idempotent, idempotency, race condition, deadlock, optimistic locking, CORS, CSRF, XSS, SQL injection, prompt injection, DDoS, SSR, CSR, hydration, virtual DOM, tree-shaking, code splitting, sharding, quorum, saga, outbox pattern, CAP theorem, consistent hashing, foreign key, composite index, OLTP, OLAP, tombstone, cascade delete, green-blue deploy, canary deploy, feature flag, kill switch, load balancer, memory leak, GC pause, stack overflow, dangling pointer, zero-copy, memoization, cold start, warm start, cache stampede, thundering herd, circuit breaker, bloom filter, eventual consistency, dead letter queue, fan-out, fan-in, backpressure, closure, hoisting, tail call, N+1 query, GIL, ORM, connection pool, write-ahead log, checksum, OAuth, JWT, API gateway, rate limiting, idempotency key, serialization, deserialization, cache invalidation, immutable, pure function, side effect, deterministic, latency, throughput, tail latency, p99, SLO, SLA, vector clock, CRDT, gossip protocol, leader election.
- Use short sentences, concrete nouns, active voice.
- Frame questions in outcome terms: what pain is avoided, what capability
  unlocks, what user experience changes.
- Close decisions with user impact: what the user sees, waits for, loses, or gains.
- User-turn override wins: if the current message asks for terse / no explanations / just the answer, skip this section.
## Context Health

During long-running skill sessions, periodically write a brief `[PROGRESS]` summary:
done, remaining, unexpected findings.

If you are looping on the same diagnostic, same file, or the same failed approach,
STOP and reassess. Progress summaries must NEVER mutate git state.
## Repo Ownership — See Something, Say Something

`REPO_MODE` controls how to handle issues outside your branch:
- **`solo`** — You own everything. Investigate and offer to fix proactively.
- **`collaborative`** / **`unknown`** — Flag via AskUserQuestion, don't fix (may be someone else's).

Always flag anything that looks wrong — one sentence, what you noticed and its impact.

<!-- /PREAMBLE -->

Build one reviewed requirement into code (or a deliverable). plan.md is the map
and can be edited by reviews; the requirement's case file, when present, is the acceptance
standard that drives the work. Progress is the branch diff — no notes file.

## Test Failure Ownership Triage

When tests fail, do NOT immediately stop. First, determine ownership.

### T1 — Classify each failure

For each failing test:

1. **Get the files changed on this branch:**
   `DIFF_BASE=$(git merge-base origin/<base> HEAD 2>/dev/null || git merge-base <base> HEAD 2>/dev/null) && git diff "$DIFF_BASE" --name-only`
   (substitute <base> with the BASE_BRANCH detected in "Detect platform and
   base branch"; degrades to the local base when there is no remote).
   If no base ref resolves at all, fall back to: `git diff HEAD --name-only`

2. **Classify:**
   - **In-branch** — the failing test file itself was modified on this branch,
     OR the test output references code that was changed on this branch, OR you
     can trace the failure to a change in the branch diff.
   - **Likely pre-existing** — neither the test file nor the code it tests was
     modified on this branch, AND the failure is unrelated to any branch change
     you can identify.
   - **When ambiguous, default to in-branch.** It is safer to stop than to let
     a broken test ship. Only classify as pre-existing when you are confident.

   This classification is heuristic — use your judgment reading the diff and
   the test output; you do not have a programmatic dependency graph.

### T2 — Handle in-branch failures

**STOP.** These are your failures. Show them and do not proceed. The developer
must fix their own broken tests before shipping.

### T3 — Handle pre-existing failures

Check `REPO_MODE` from the preamble output.

**If REPO_MODE is `solo`** — use AskUserQuestion (follow the AUQ format from
the preamble), one question per failure group:
- Title: "N pre-existing test failures — not from your changes"
- List each failure with file:line and brief error description; note that this
  is a solo repo, so the user is the only one who will fix these.
- Options: A) Investigate and fix now (human ~2-4h / CC ~15min) —
  B) Add as P0 TODO, fix after this branch lands — C) Skip — I know about
  this, ship anyway.
- Recommendation: A (fix now while the context is fresh), Completeness: 9/10.

**If REPO_MODE is `collaborative` or `unknown`** — use AskUserQuestion, one
question per failure group:
- Title: "N pre-existing test failures — not from your changes"
- List each failure with file:line and brief error description; note that this
  is a collaborative repo — these may be someone else's responsibility.
- Options: A) Investigate and fix now anyway — B) Blame + assign an issue to
  the author — C) Add as P0 TODO — D) Skip, ship anyway.
- Recommendation: B (assign it to whoever broke it so the right person fixes
  it), Completeness: 9/10.

### T4 — Execute the chosen action

If **"Investigate and fix now"**:
- Root cause first, then minimal fix.
- Commit the fix separately from the branch's changes:
  `git commit -m "fix: pre-existing test failure in <test-file>"`
- Re-run the tests to confirm green, then continue with the workflow.

If **"Add as P0 TODO"**:
- If `TODOS.md` exists, append the entry; if it does not exist, create it
  with a standard header first.
- The entry must include: a title, the error output, which branch it was
  noticed on, and priority P0.
- Continue with the workflow — treat the pre-existing failure as non-blocking.

If **"Blame + assign an issue"** (collaborative only):
- Find who likely broke it. Check BOTH the failing test file AND the production
  code it tests:
  ```bash
  # Who last touched the failing test?
  git log --format="%an (%ae)" -1 -- <failing-test-file>
  # Who last touched the production code the test covers? (often the actual breaker)
  git log --format="%an (%ae)" -1 -- <source-file-under-test>
  ```
  If these are different people, prefer the production code author — they
  likely introduced the regression.
- Create an issue assigned to that person, using the PLATFORM printed by the
  base-branch detection step:
  - **If github:**
    ```bash
    gh issue create \
      --title "Pre-existing test failure: <test-name>" \
      --body "Found failing on branch <current-branch>. Failure is pre-existing.\n\n**Error:**\n\`\`\`\n<first 10 lines>\n\`\`\`\n\n**Last modified by:** <author>\n**Noticed by:** parax on <date>" \
      --assignee "<github-username>"
    ```
  - **If gitlab:**
    ```bash
    glab issue create \
      -t "Pre-existing test failure: <test-name>" \
      -d "Found failing on branch <current-branch>. Failure is pre-existing.\n\n**Error:**\n\`\`\`\n<first 10 lines>\n\`\`\`\n\n**Last modified by:** <author>\n**Noticed by:** parax on <date>" \
      -a "<gitlab-username>"
    ```
- If neither CLI is available, or the assignee flag fails (user not in the
  org, etc.), create the issue without an assignee and note in the body who
  should look at it.
- Continue with the workflow.

If **"Skip"**:
- Continue with the workflow.
- Note in output: "Pre-existing test failure skipped: <test-name>"

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts search <slug> <query>` (query = this skill's domain — e.g. `plan`, `arch-review`, `implement`). Use `--limit 5` for focused recall. Note "Learning applied: [key] (conf N)" when one informs a step.

## Detect platform and base branch

Before any diff-based step, detect the git hosting platform and determine which
branch this work targets (the PR/MR target branch, or the repo's default branch
when no PR/MR exists):

```bash
bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-base-branch.ts
```

The command tries, in order: the open PR/MR's target branch (gh/glab), the
repo's default branch (gh/glab API), `git symbolic-ref refs/remotes/origin/HEAD`,
`origin/main`, `origin/master`. If all fail, it falls back to `main`.
It prints `PLATFORM: github|gitlab|unknown` and `BASE_BRANCH: <name>`.

In every subsequent `git diff`, `git log`, `git merge-base`, `git fetch`,
`git merge`, PR/MR creation command, and any other command that takes the
base branch, substitute the printed `BASE_BRANCH` wherever the instructions
say "the base branch" or write `<base>`. Keep `PLATFORM` for any later step
that talks to the hosting platform (gh/glab).

---

## Step 0 — Pre-flight

1. **Locate the plan.** Plans are flat files keyed by the git branch they were
created on (filename format: {USER}-{BRANCH}-plan-{DATETIME}.md). Locate by the branch you are on now,
not by global recency (no backlog, no status registry).
- Dispatched, or a plan filename was given → use it directly.
- Otherwise → run:

```bash
setopt +o nomatch 2>/dev/null || true  # zsh compat
branch=$(git branch --show-current)
if [ -z "$branch" ]; then
  echo "PLAN: DETACHED_HEAD"
  exit 1
fi
branch_safe=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts branch "$branch")
# Branch-specific first, then any-branch fallback
PLANS=$(ls -t ~/.parax/projects/<slug>/*-${branch_safe}-plan-*.md 2>/dev/null)
[ -z "$PLANS" ] && PLANS=$(ls -t ~/.parax/projects/<slug>/*-plan-*.md 2>/dev/null)
echo "$PLANS"
```

- **branch is empty (detached HEAD)** → STOP. The bash above exits 1.
  "Detached HEAD — no branch to locate a plan on. Switch to a branch first
  (`git checkout <branch>` or `git switch <branch>`). Without a branch the
  skill cannot tell which plan you are working on."
- **0 lines** (no plan on this branch and no any-branch fallback) → STOP.
  "No plan on branch <branch> — run /plan, or switch to the
  branch whose plan you meant."
- **1 line** → use it. State "Working on: <plan-file>".
- **2+ lines** → do NOT auto-pick the newest. AskUserQuestion: show the candidates
  (id + datetime) and let the user choose which to work on.

Whether that plan is at the right phase for THIS step is decided by this
skill's own gate below (not here).

2. **Gate the plan doc.** Read plan.md; verify all 10 mandatory `## ` sections (per gen-plan-sections) are present
   and non-empty (LLM-read — there is no validator script). All present and non-empty →
   proceed. Sections missing or empty → BLOCKED (plan.md structurally broken). plan.md
   missing or unreadable → BLOCKED.

3. **Load prior learnings.**
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts search <slug> implement`

---

## Step 1 — Consume the inputs

1. **plan.md** (always, read-only): `## Narrowest Wedge` (which slice to build) ·
   `## Constraints` (red lines) · `## Recommended Approach` · `## Risks & Drawbacks`.

2. **Review gate + findings** (read the ledger — judge from raw records).
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-review-log.ts read <slug>`.
   The output is a JSON array of all review records, followed by `---HEAD---`
   with the current commit.
   - **Ledger integrity**: parax-review-log read skips malformed JSON lines (warned
     on stderr). If the output contains fewer records than expected or has gaps,
     inspect the raw file at `~/.parax/projects/<slug>/<branch>-reviews.jsonl`
     and fix or remove bad lines, then re-run.
   - **Review gate** (LLM-judged from raw records — no pre-computed fields):
     Find the most recent records per type within the last 7 days:
     - A `type: "arch-review"` record with `status: "clean"` exists → proceed.
     - No clean arch-review record → BLOCK:
       "Plan has not passed arch-review. Run /arch-review first."
     - A `type: "plan-review"` record with `status: "clean"` exists — this is
       a positive signal but NOT sufficient alone; the arch-review gate above
       is the hard requirement.
     implement writes real code — it does NOT proceed on an unreviewed plan.
   - **Staleness detection** (commit-based, not content-hash):
     Compare the arch-review record's `commit` field against current HEAD:
     `git rev-list --count <record-commit>..HEAD`.
     - > 0 commits → the plan may be stale: "N commits since arch-review —
       the review may no longer cover this plan. Run /arch-review to re-review."
     - = 0 → the reviewed plan is at the current HEAD; proceed.
     - No `commit` field (legacy record) → warn "arch-review predates commit
       tracking — proceeding; re-run /arch-review to enable staleness detection."
   - **Read substance from plan body**, not from the thin REPORT table:
     - `## Implementation Contract` → inputs/outputs, error returns, data shape to code against
     - `## Failure Modes` → each failing path's rescue action + test coverage
     - `## Implementation Tasks` → what to build, in priority order
     - `## Narrowest Wedge` + `## Constraints` → build boundary

3. **The case file** `~/.parax/projects/<slug>/{branch_safe}-case.md` (if present): the BDD
   examples that drive the build. Absent → classic TDD.

4. **Codebase structure.** Before writing code, you MUST probe the existing structure —
   especially on change/refactor work where caller/callee relationships determine safe
   change boundaries.

   **Codegraph Probe Rules**

Every fact must come from codegraph or Read, or be marked "unverified". Do not fabricate.

### Availability

Call /codegraph (external adapter). It owns the availability probe; the caller degrades:
- Available (exit 0) → use all codegraph structured data
- Stale (exit 2) → data may be behind the working tree; use existing data with caution;
  cross-verify critical findings with Read
- Unavailable (exit 1) → codegraph outputs "unavailable", degrade to Glob + Read + grep
- Do NOT re-run codegraph's own probe (but do execute the fallback below)

### Degrade path

| Priority | Tool | Degrade |
|----------|------|---------|
| Module structure | codegraph files | Glob top-level dirs + build files |
| Related code | codegraph explore | Grep keywords + Read key files |
| Caller relationships | codegraph callers | grep class/method name across project |
| Deep read (fix) | codegraph explore full chain | Read file by file, grep calls |
| Deep read (refactor) | codegraph callers/impact/explore | grep every public method; Read core files |

### Marking

- codegraph source → mark "[source: codegraph]"
- Degraded source → mark "[source: Glob/Read, non-indexed]" or "🟡 callers from grep, may miss some"
- Neither available → mark "🟡 not obtained"

   **Discover the test command:** read the project's build config (package.json / pyproject.toml / etc.) to find the real test command. Never guess from habit; if uncertain, ask the user.

---

## Step 2 — Branch, detect progress, build

### 2.1 Branch
- Working tree dirty → STOP: "uncommitted changes are present — a previous run may have left
  work part-way. Commit it, or `git restore` to discard, then re-run."
- Build on the branch you are already on — implement does NOT create or switch branches.
  Sanity check: compare the BRANCH segment of the
  plan file against the current branch, BOTH sanitized through the same function so the
  comparison is exact:
  `current=$(git branch --show-current)`
  `current_safe=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts branch "$current")`
  Mismatch → soft warn ("you picked the plan for branch key <X> but you are on
  <Y> — switch, or confirm you mean to build here"), then proceed only on the user's
  nod.

### 2.2 Detect progress (every entry — first run and resume)
The progress record is the branch diff + the tests, not a state file (nothing extra to keep
in sync). This match is LLM-judged, not script-enforced: parax's case are prose Gherkin with
no runner, so nothing mechanically links a scenario to a test — read and judge, then confirm.
1. `DIFF_BASE=$(git merge-base origin/<base> HEAD 2>/dev/null || git merge-base <base> HEAD 2>/dev/null) && git diff "$DIFF_BASE"` → the branch diff (degrades to local base when no remote).
2. Read the branch diff + the existing tests, and judge against the case file which
   case are already covered.
3. **Produce a structured coverage report** — one row per scenario:
   | Scenario | Test file:line | Evidence | Coverage | Confidence |
   |----------|---------------|----------|----------|------------|
   | S1: ... | path/to/test.ts:42 | test asserts the expected behaviour | covered | high |
   | S2: ... | — (no test found) | — | uncovered | — |
   Every scenario MUST have a row. Omit nothing. The table makes LLM judgment
   explicit and auditable — /review and the user can spot-check any row.
   ⚠️ **These are LLM coverage judgments, not mechanical proof.** When evidence is
   partial or confidence is low, treat the scenario as uncovered unless the user
   confirms otherwise.
4. Present the finding to the user — never silently skip:
   - All case covered (all rows covered or confirmed by user) → "already
     implemented; nothing to build → run /review." Stop.
   - Some covered → name what is done vs unfinished, "resume from the first
     unfinished one?" — confirm, then build only the unfinished ones.
   - None covered → fresh implementation (the normal first run).

### 2.3 Build

**Load the coding standards FIRST — before writing any code.** These are the same
shared-floor rules /review audits against later (one source of truth, read at
write-time and review-time), so building to them means the review finds less.
1. **Universal floor (always):** Read
   `${CLAUDE_PLUGIN_ROOT}/skills/code-checklist/references/checklist.md` — the
   write-time rules (build only what's specified, plan the routine, handle every
   failure path, verify before claiming done).
2. **Domain rules (what this plan touches):** use the selection rules in
   `${CLAUDE_PLUGIN_ROOT}/skills/code-checklist/SKILL.md` (## The reference
   files) to determine which domain checklists apply. Feed the plan's file list
   (from `## Implementation Tasks` Files fields + `## Narrowest Wedge`)
   against those rules. Read each `${CLAUDE_PLUGIN_ROOT}/skills/code-checklist/references/<name>.md`
   the rules select as LOAD. No file list or cannot determine → read ALL domain
   checklists (correctness, engineering, maintainability, testing, security,
   performance, data-migration) as the safe default — better to over-read than
   miss a security/migration rule — and say so.

Then build:
- **case file present** — the BDD examples drive; invoke **/tdd** for the
  RED→GREEN→REFACTOR discipline. Per scenario, judge its level (contract vs acceptance) using
  /bdd's abstraction rules — the case file carries no stored level, so infer it from the scenario:
  - **acceptance-level** (user-facing behaviour) → double loop: translate the scenario's
    Given/When/Then into an acceptance test (RED), then run the inner /tdd loop
    (RED→GREEN→REFACTOR) to drive out the units until the acceptance test is green.
  - **contract-level** (a pure function / parser / gate) → single loop: translate the scenario
    directly into a plain unit test (Gherkin at unit level is overkill), then /tdd.
  - Each scenario built + its verify green → one commit.
- **no case file** — classic single-loop /tdd (RED→GREEN→REFACTOR) with
  triangulation (generalise only on the 2nd example); commit each logical unit.
- Honour the arch-review reuse / failure-modes / data-flow / security findings,
  and stay inside the plan's Wedge + Constraints. (Codebase structure was already probed in Step 1.4 — use those findings here.)
- **A design-level hole surfaces while building** (the plan itself is wrong, not a coding
  detail) → do NOT force it into code. STOP and tell the user.
  - Fix the problem in plan.md directly.
  - After editing, re-validate: read plan.md, verify all 10 mandatory `## ` sections (per gen-plan-sections)
    are present and non-empty; must pass. If not → fix and re-validate.
  - **The old arch-review verdict is now stale** — plan content changed. Hard STOP:
    "Plan content changed — the old arch-review no longer covers this plan.
    Run /autoplan or /arch-review to re-review before continuing implement."
  - Do NOT continue building until arch-review passes again on the revised plan.
  plan.md can be edited by reviews throughout.
- Run the requirement's verify commands before each commit (the test command comes from the
  project's build config — /tdd reads it, never guesses). Not green → don't commit. Commit fails → STOP.

**Anti-shortcut clause for implementation:** Don't delete or weaken a test
to make the suite green. Don't skip verify before committing. Don't claim a
scenario is covered without reading the test that proves it. Don't mark work
as done without running the real test command and seeing the green output.
Each of these is a shortcut — recognize it, and stop.

When picking a library / API / version to write against, verify it before relying on it:

**Web-verify the library / API / version chosen while writing the code** (software/mixed only; skipped for document projects).

Run BEFORE the second-opinion step (Outside Voice / Adversarial Review) so its
findings become ammunition for the challenge:
1. Privacy gate (ask first): "Search with generalized terms only — no project name, no
   internal identifiers?" Decline → skip, mark 🟡 "web-verify skipped — privacy".
2. One targeted search (native WebSearch), at most one: "<library> <version> current best practice" / "<API> deprecated breaking change".
   The question to answer: Is this library/API current and non-deprecated? Right version & signature? A now-standard alternative? When a result raises doubt, surface it and ask the user before relying on it.
3. Found precedent / counter-evidence → record it as a finding WITH its source URL.
4. Found NOTHING → that is itself a signal: mark 🟡 "no precedent found — possibly novel
   or niche; flag for the user to confirm it is intended, not a guess".
5. Search fails / WebSearch unavailable / internal-only system with no public prior art →
   degrade, mark 🟡 "web-verify unavailable", do NOT block.

---

## Step 3 — Exit

When every scenario / logical unit is built, all commits are in, and verify is
fully green, the implementation is complete. The commits on the branch ARE the
record — there is no status file to write. Stopped early → the next /implement run resumes
via the branch-diff progress detection (Step 2.2). Ready for /review.

## Next Steps

All commits in. Next: /review (code-review this implementation).

_Capture learnings_: if you found a durable, non-generic insight this session, log it:

```bash
bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts log <slug> '{"type":"TYPE","key":"SHORT-KEY","insight":"one-line description","confidence":8,"source":"observed","skill":"implement","files":["path/to/file"]}'
```

**Types:** `pattern` (reusable), `pitfall` (avoid), `preference` (user-stated, no decay), `architecture` (structural), `tool` (library/framework), `operational` (env/CLI/workflow), `investigation` (root cause finding). **Confidence:** 1-10 — be honest: an observed pattern you verified in the code is 8-9, an inference you are not sure about is 4-5, an explicit user statement is 10. **Source:** `observed` | `inferred` | `user-stated` | `cross-model` — user-stated and cross-model never decay. **skill:** pre-filled with this skill's name (provenance for future recall) — keep it as is. Skip filler — one real insight > ten generic notes.
