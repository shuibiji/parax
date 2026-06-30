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
# 插件自检
if [ ! -d "${CLAUDE_PLUGIN_ROOT}/bin" ]; then
  echo "ERROR: parax plugin not installed. ${CLAUDE_PLUGIN_ROOT}/bin not found."
fi

# 项目 slug(跨 session 稳定键)
SLUG=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)" 2>/dev/null || echo "unknown")
echo "SLUG: $SLUG"

# per-project 存储根:routing-declined / deferred.md / plan 文件等都落在此,
# 后续步骤用裸 touch/重定向写入,先建好父目录,避免首次运行(目录尚不存在)写入即崩
mkdir -p ~/.parax/projects/"$SLUG"

# 路由注入状态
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

# 项目 git 根目录:子代理派发时必须传这个——否则子代理 cwd 可能是
# 插件仓库而非目标项目,plan 里相对路径引用的代码文件就无法解析
REPO_ROOT=$(git rev-parse --show-toplevel 2>/dev/null || echo "")
# stderr 已在 rev-parse 里吞掉,但某些 git 版本仍可能漏:fatal 信息无伤大雅
echo "REPO_ROOT: $REPO_ROOT"

# session 标记(用于统计并发会话数)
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

<!-- /PREAMBLE -->

Build one reviewed requirement into code (or a deliverable). plan.md is the map
and can be edited by reviews; the requirement's case file, when present, is the acceptance
standard that drives the work. Progress is the branch diff — no notes file.

## Test Failure Ownership Triage

When tests fail, do NOT immediately stop. First, determine ownership.

1. **Get the files changed on this branch:**
   `DIFF_BASE=$(git merge-base origin/<base> HEAD 2>/dev/null || git merge-base <base> HEAD 2>/dev/null) && git diff "$DIFF_BASE" --name-only`
   (<base> is the default branch — typically main or master; the preamble
   already has branch context; degrades to the local base when there is no remote).
   If no base ref resolves at all, fall back to: `git diff HEAD --name-only`

2. **Classify each failure:**
   - **In-branch** — the failing test file was modified on this branch, OR the
     test output references code changed on this branch.
   - **Likely pre-existing** — neither the test file nor the code it tests was
     modified on this branch.
   - **When ambiguous, default to in-branch.** It is safer to stop than to let
     a broken test ship.

3. **Handle:**
   - **In-branch** → **STOP.** Show the failures. Do not proceed until fixed.
   - **Pre-existing** → use AskUserQuestion (follow the AUQ format from the
     preamble). One question per failure group:
     - Title: "N pre-existing test failures — not from your changes"
     - List each failure with file:line and brief error description.
     - Options: A) Fix now (human ~1-3h / CC ~10min) — root cause, minimal fix,
       separate commit — B) Add as P0 TODO — C) Skip, accept risk.
     - Recommendation: A (fix now while context is fresh), Completeness: 9/10.
     If A is chosen: apply root-cause-first investigation, commit separately,
     then re-run the tests to confirm green.

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts search <slug> <query>` (query = this skill's domain — e.g. `plan`, `arch-review`, `implement`). Use `--limit 5` for focused recall. Note "Learning applied: [key] (conf N)" when one informs a step.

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
   `${CLAUDE_PLUGIN_ROOT}/skills/coding-standards/references/checklist.md` — the
   write-time rules (build only what's specified, plan the routine, handle every
   failure path, verify before claiming done).
2. **Domain rules (what this plan touches):** use the selection rules in
   `${CLAUDE_PLUGIN_ROOT}/skills/coding-standards/SKILL.md` (## The reference
   files) to determine which domain checklists apply. Feed the plan's file list
   (from `## Implementation Tasks` Files fields + `## Narrowest Wedge`)
   against those rules. Read each `${CLAUDE_PLUGIN_ROOT}/skills/coding-standards/references/<name>.md`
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
bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts log <slug> '{"type":"TYPE","key":"SHORT-KEY","insight":"one-line description","confidence":8,"source":"observed","files":["path/to/file"]}'
```

**Types:** `pattern` (reusable), `pitfall` (avoid), `preference` (user-stated, no decay), `architecture` (structural), `tool` (library/framework), `operational` (env/CLI/workflow), `investigation` (root cause finding). **Confidence:** 1-10. **Source:** `observed` | `inferred` | `user-stated` | `cross-model` — user-stated and cross-model never decay. Skip filler — one real insight > ten generic notes.
