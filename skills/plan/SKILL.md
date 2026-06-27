---
name: plan
description: |
  First pipeline phase. Turn a vague ask into a verified, evidence-backed
  validated plan.md inside a fresh plan folder. Search before building,
  evidence over claims, the user decides.
  plan produces the plan folder and the plan.md.
  Use when asked to "plan a feature", "break down a requirement", "design X".
allowed-tools:
  - Bash
  - Read
  - Glob
  - Grep
  - Write
  - Edit
  - WebSearch
  - Agent
  - AskUserQuestion
triggers:
  - plan this feature
  - break down the requirement
  - 规划 / 需求拆解
preamble-tier: 3
metadata:
  version: "3.0.0"
---

<!-- PREAMBLE (tier 3) -->
<!-- preamble:env -->
Self-check: verify `${CLAUDE_PLUGIN_ROOT}` exists and contains a `bin/` directory.
If not → stop. "Plugin not installed."
Resolve the project slug ONCE at entry:
`slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")`
and reuse it for every per-project store path: learnings + plan folders
under `~/.parax/projects/{slug}/`. The slug is the stable key across sessions.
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
skill and consumes specific artifacts in the plan folder.

`plan → autoplan → case → implement → review`

- **plan** — the only writer of the plan folder + locked plan.md.
- **autoplan** — dispatches sub-reviews inline; writes unified `## REVIEW REPORT` to plan.md.
- **plan-review** — 7-dimension audit; each finding → AskUserQuestion → Edit plan.md directly.
- **arch-review** — 6-dimension technical audit; same interactive Edit pattern.
- **case** — writes per-plan behavior case (case.md).
- **implement** — one plan = one branch + commits tagged [<plan-id>].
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

1. **Which plan** — `ls -t ~/.parax/projects/<slug>/*-plan-*.md | head -1`
   → the current plan on the branch you are on. Empty = nothing in flight here.
   (Note: a detached HEAD also returns empty — plans are branch-keyed. If
   `git branch --show-current` is empty, warn the user to switch to a branch.)

2. **What phase** — look at that plan's files + git:
   - `plan.md` → planned (locked why-snapshot).
   - plan.md has `## REVIEW REPORT` section with PASS verdict → reviewed; /case or /implement ready.
   - `case.md` → behaviour spec written; /implement ready.
   - `[<plan-id>]` commits on the branch (`git log --grep`) → implementation under way.
   - `latestCodeReviewClean: true` in the ledger (`cat ~/.parax/projects/<slug>/$(git branch --show-current)-reviews.jsonl`)
     → reviewed and closed (done); a clean-but-contradictory review row does NOT count.
     The `review-<dt>.md` written alongside is its human report.
## Project Environment Discovery

Skills run inside the USER'S project — its stack is unknown at build time.
Discover, never assume:

- Read the project's build config (package.json / pyproject.toml / pom.xml /
  build.gradle / Cargo.toml / go.mod / Gemfile / Makefile ...) to find the real
  test / lint / typecheck commands.
- Never guess a runner from habit. Still uncertain after reading → ask the user.
- Prefer what the project already defines (script entries, CI config, Makefile
  targets) over inventing a new command line.
<!-- /PREAMBLE -->

Turn a fuzzy request into a plan.md in its own plan folder.
Downstream reads it as a why-snapshot; execution truth lives in the
implementation. No code is written here.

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
     // parax omits "spawned" (no conductor multi-session) and "auto-decide denial"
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

_Prior learnings_: load relevant entries via `bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts search <slug> <query>` (query = this skill's domain). Note "Learning applied" when one informs a step.

## Iron contract — a plan.md on disk is always a validated one

Write `plan.md` directly, then validate it (Step 6.2,
`Read plan.md, verify all 12 required ## sections are present and non-empty). It is "done"
once (a) validation passes and (b) the user explicitly approves. plan.md is the
living design doc: /plan writes the initial version, and downstream reviews
(plan-review, arch-review, autoplan) can edit any section directly when they find
a problem — the fix goes into the plan body, not a separate file or a supersede
round-trip. Reviews also append a single `## REVIEW REPORT` section at the end
(delete-old-write-new). If validation never passes (max 3 tries) or the user
walks away, delete plan.md + the folder — zero traces.

---

## Step 0 — Pre-flight (every run)

1. **Locate the project.** The slug is resolved by preamble — use it directly.

2. **Gate check.** Skipped — plan creates the plan doc. There is nothing to validate yet.

3. **Project rules.** CLAUDE.md is auto-loaded by Claude Code at session start —
   already in context, no manual read needed.

4. **Read the input.** The user's stated ask lives in the conversation —
   Step 0 reads it but never consumes it, Step 1 picks it up verbatim.
   The codebase is scanned in Step 1 via /codegraph.

5. **Load prior learnings.**
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts search <slug> <query>`
   (query = plan + requirements gathering). If matched → "Prior learning applied:
   [key] (conf N, date)".

### Check for an in-flight requirement

One requirement at a time per branch. The "current" one is the latest plan on the branch
you are on. No backlog.
`ls -t ~/.parax/projects/<slug>/*-plan-*.md | head -1 "$(git branch --show-current)"`
→ the latest plan id on this branch. If `git branch --show-current` is empty
(detached HEAD), the script returns empty — no branch, no plan to resume.

- **Detached HEAD** (`git branch --show-current` empty) → STOP. "You are on a
  detached HEAD; plans are keyed to the current branch. Without a branch a plan
  cannot be located by downstream skills (locate hard-stops on empty branch).
  Switch to a branch first: `git checkout <branch>` or `git switch <branch>`."
- **Empty** → no prior work; proceed to Step 1 (fresh requirement).
- **A latest exists** → is it done? Ask the ledger, not the files. Run
  \`cat ~/.parax/projects/<slug>/$(git branch --show-current)-reviews.jsonl\`
  and apply the four-part **completed** definition from Related Plan Discovery Row 1 (below) —
  the single canonical place that spells it out. Meets it → **Done**, proceed to Step 1 for
  the new requirement.
  - **Anything else** (no final review, final review has issues, reviews not all
    clean, commits after review) → **In-flight**. Ask via AskUserQuestion:
    "An in-flight requirement exists: <plan-id>. Continue it, or start a new one
    (the new one becomes the latest)?"
    - **Continue** → EXIT plan; point the user at its next step.
    - **Start new** → Step 1.

Only check ONCE. Do not force.

### Related Plan Discovery

After the user states what they want to build (the ask is in conversation),
search existing plans for content overlap BEFORE investing in deep investigation.

**Extract keywords** — 3-5 significant, concrete keywords from the user's ask.
Good: "authentication", "JWT", "login", "OAuth", "session".
Bad: "improve", "feature", "system".
If fewer than 3 keywords can be extracted, search with what you have (minimum 1).
Build the `-e` list only from non-empty keywords — never pass `-e ""`
(empty pattern matches everything).

**Search (script, not by eye). Use FIXED-STRING, case-insensitive matching:**
keywords can contain regex metacharacters (C++, OAuth 2.0, foo.bar) — using
`-F` avoids false matches or syntax errors; `-i` catches case variants.
```bash
# <slug> is the sanitized project slug from the preamble (bun bin/parax-slug.ts output).
# It is already clean; use it directly — do NOT re-sanitize.
plan_dir=~/.parax/projects/<slug>
if [ ! -d "$plan_dir" ]; then
  echo ""  # first plan ever — nothing to search
  exit 0
fi
# rg preferred; degrade to grep. -F = fixed-string, -i = case-insensitive.
# Build the -e list dynamically — number of keywords varies (1-5). Hardcoding
# -e "$kw1" -e "$kw2" -e "$kw3" when fewer than 3 were extracted produces
# -e "" which matches EVERYTHING (false-positive on every prior plan).
args=()
for kw in "$kw1" "$kw2" "$kw3" "$kw4" "$kw5"; do
  [ -n "$kw" ] && args+=(-e "$kw")
done
if command -v rg >/dev/null 2>&1; then
  rg -l -F -i "${args[@]}" "$plan_dir" --glob "*/plan.md" 2>/dev/null
else
  grep -Rl -F -i "${args[@]}" "$plan_dir" --include="plan.md" 2>/dev/null
fi
```

- **rg exit 1 / grep exit 1** → no matches found (normal, not an error).
  Proceed to Step 1 silently.
- **rg/grep exit ≥2, or command not found** → warn "Could not search prior
  plans — proceeding without dedup check." Do NOT block. Proceed to Step 1.
- **≥1 file paths returned (exit 0)** → **filter first**: keep only paths whose
  parent-directory name passes the plan-id format
  (`USER-BRANCH-YYYYMMDD-HHMMSS`). This gate ensures a stray `plan.md`
  elsewhere is never mistaken for a plan. Discard non-matching paths silently.
- Then read each remaining plan.md's `## Problem Statement` and
  `## Narrowest Wedge` (first 20 lines of each). **Skip `> Continues:` metadata
  lines** — these lineage breadcrumbs would otherwise produce false-positive
  keyword hits on future runs. **LLM judges relevance**: is this genuinely
  about the same problem space? Skip unreadable plan.md files.

**Determine status and stage for each genuinely related plan.**

Stage from **journal as machine truth**, not from grepping `## REVIEW REPORT`
in the file (the report is human-facing; journal is authoritative). Use
`cat ~/.parax/projects/<slug>/$(git branch --show-current)-reviews.jsonl` → read
`reviewState` directly (the script already selects latest-per-type internally).
Supplement with filesystem + git for signals the journal doesn't carry
(case.md presence, tagged commits). **Check strongest signal first**
(top row wins):

| # | Conditions (cumulative AND) | Stage | Next command |
|---|---|---|---|
| 1 | `reviewState: "clean"` **and** `hasCleanArchReview: true` **and** `latestCodeReviewClean: true` **and** no `[plan-id]` commits after that review's timestamp | **completed** | (N/A — user picks "Build on" to create a linked new plan) |
| 2 | `[plan-id]` commits exist (via `git log --all --grep "[<plan-id>]" --fixed-strings`), not completed | **building** | `/implement`(resume) |
| 3 | `case.md` present in plan dir, no `[plan-id]` commits | **ready to build** | `/implement` |
| 4 | `reviewState: "clean"`(reviews passed), no `case.md` | **reviewed** | `/case`(if no unresolved findings); `/autoplan`(if issues found) |
| 5 | `reviewState: "issues"`(reviews ran, findings open) | **needs re-review** | `/autoplan` |
| 6 | `reviewState: "none"`(no reviews yet) | **planned** | `/autoplan` |

**Row 4 verdict check.** `reviewState: "clean"` → `/case` then `/implement`.
If the journal shows any `unresolved > 0` among the latest review records,
route to `/autoplan` instead. Never send a plan with unresolved findings to
case/implement.

**Row 1 completion guard.** "Completed" means the final review is clean AND
no new `[plan-id]` commits were made after that review. If commits post-date
the clean review, the plan is **building** (row 2), not completed — stale
clean reviews must not misclassify actively-changing plans.

**`git log` for commit detection.** Use `--all` (search the whole repo), not a
branch name — the branch segment in the plan-id is sanitized
(`feature/Auth` → `feature-auth`) and may not match any real git ref.

**Surface to the user.** For each genuinely related plan, state:
plan-id, the branch key from the plan-id (sanitized — may differ from the real git
branch name; call it "plan branch key", not "branch"), Problem Statement
summary(1 line), stage, and next command.

**Ask (one AskUserQuestion).** The verb is different for Unfinished vs Done
plans — do NOT use the same word for both. Unfinished = **Resume**(go back to
that branch and pick it up). Done = **Build on**(create a new linked plan on
the CURRENT branch).

Also: if the Step 0 in-flight check already surfaced a plan-id, **exclude it**
from this list — the user already decided whether to continue it. Don't ask
twice about the same plan.

- **0 genuinely related** → proceed silently to Step 1.
- **Status unknown**(journal unreadable, branch deleted, plan.md missing):
  show the match as 🟡 informational only. **Only "Start fresh" is offered.**
- **1 match, Unfinished**: "Related plan found: <id>, plan branch key <key>
  (<stage>). Resume it, or start fresh?"
  - **Resume** → EXIT /plan. Tell user:
    1. "The plan branch key is sanitized (e.g. `feature-auth`); your real git
       branch may differ (e.g. `feature/Auth`). Check with `git branch`
       before switching."
    2. "Commit or stash any uncommitted changes before switching branches."
    3. "Then run <next-command>." State the exact command from the table above.
  - **Start fresh** → Step 1.
- **1 match, Done**: "Related plan found: <id> (completed, plan branch key <key>).
  Build on it (new plan on current branch, linked), or start fresh?"
  - **Build on** → Step 1. The new plan.md will carry
    `> Continues: <old-plan-id>` as its first line; the plan journal record
    (Step 6.3) will include `"continues":"<old-plan-id>"`. Old plan is unchanged.
  - **Start fresh** → Step 1.
- **2+ matches** → numbered list, each choice labelled by its action:
  "Resume <id> (<stage>, plan branch key <key>)" for Unfinished,
  "Build on <id> (completed, plan branch key <key>)" for Done,
  🟡 informational entries for unknown-status plans,
  plus a final "None — start fresh". Exactly one choice per match plus the
  None option.
  - User picks a match → same handling as 1-match above.
  - User picks "None" → Step 1.

**Guard.** This step is advisory ONLY. The user can always say "start fresh"
and proceed. It MUST NOT block /plan. The search is best-effort:
rg/grep failure, unreadable plan.md files, or ambiguous keywords → warn
if necessary, proceed anyway. False negatives (failing to find a genuinely
related plan) are acceptable — false positives (nagging about unrelated plans)
are worse, so the LLM should err toward "not related" in borderline cases.

---

## Step 1 — Code Investigation

All facts come from codegraph or Read. LLM does not fabricate.

## Codegraph Probe Rules

Every fact must come from codegraph or Read, or be marked "unverified". Do not fabricate.

### Availability

Call /codegraph (external adapter). It owns the availability probe; the caller degrades:
- Available → use all codegraph structured data
- Unavailable → codegraph outputs "unavailable", degrade to Glob + Read + grep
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

### 1.5 Deepen as the work demands

How deep you read depends on what THIS work touches — not on a pre-judged label:

- **Fixing a bug** → trace the bug chain:
  codegraph explore from symptom to root cause (file:line)
  Output: "Bug at file:line → triggered by X → affects Y"

- **Restructuring or broadly changing existing code** → deep-read the modules:
  codegraph callers → dependency matrix (per module, how many external callers)
  codegraph impact → blast radius of each core entry point
  codegraph explore → source (branches/exceptions/closed loops)
  Output: full module map + call graph + blast radius
  Reverse-engineered requirements from code: each branch → business rule /
    each exception → closed loop or swallowed / dead code → tagged

- **Adding a fresh capability** → the surrounding hook-up points are enough; proceed to Step 2.

---

## Step 2 — Challenge the Premise

**Even when the user hands you a fully-formed plan, this step is not optional.** A complete,
confident-looking proposal is the case that most needs premise-challenging — not the one that
earns a skip. You may move faster through questions the user already answered in their proposal,
but you still challenge every premise (and, when the work has real alternatives, still force ≥2
approaches in Step 4).
Writing down what the user handed you, unexamined, is the failure here.

**Use the AUQ format (see AskUserQuestion Format above) for every question.**
One question at a time. Wait for answer.
Can't answer → 🟡 label "unverified premise", do NOT block. Write into Open Questions.

## Question Format

Every question follows this structure. Do not skip any section.

### Evidence Standard

Each question must define:

- **🟢 Pass**: what a specific, evidence-backed answer looks like
- **🔴 Red flag**: what a vague, hand-waving, or unverified answer looks like
- **🟡 Unverified premise**: user cannot answer → label it, DO NOT block. Write into Open Questions.

### Example (BAD vs GOOD)

Every question must include concrete BAD and GOOD examples showing the difference
between a weak answer (accepted without challenge) and a strong one (specific,
evidence-backed, pushed deeper).

```
[Example]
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
- Do not ask more questions than the printed diagnostic questions that apply to this work.

### Diagnostic Questions

Ask only the angles that fit THIS work. One question at a time, in a sensible order.
Each angle's bracket tag is its trigger: if it doesn't apply to this work, skip it.
Never recite as a checklist. Judging the answers (🟢 pass / 🔴 push back / 🟡 label) is YOUR work.

Q — Should this be done at all? What is the concrete pain? [always]
  🟢 Pass: points to a concrete source — issue / user feedback / log line / data / a real code smell; can name the cost of NOT doing it (for a bug, quantify the harm happening now: scope / frequency / severity)
  🔴 Red flag: "feels like we should" / "the code is messy" / "someone mentioned it" / "happens occasionally, probably fine"

Q — What exactly, and what is explicitly OUT? [always]
  🟢 Pass: concrete behaviour/scope PLUS an explicit non-goal (what this round will NOT touch)
  🔴 Red flag: "build an X system" (vague) / states scope but draws no boundary

Q — Is the bug real, and can you reproduce it? [fixing a bug — web search for known issues]
  🟢 Pass: has repro steps / logs / a stack trace; checked whether it is a known or already-fixed issue
  🔴 Red flag: "a user said it's broken" with no reproduction

Q — Where is the root cause? [fixing a bug]
  🟢 Pass: located to file:line with the trigger chain (ask "why" until the root, not the symptom)
  🔴 Red flag: "let me just add a null check and see"

Q — Has anyone solved this already? [opening a new capability — web search]
  🟢 Pass: searched; lists existing libraries / patterns / prior art, each with a source
  🔴 Red flag: jumps to "I'll write my own" without looking

Q — Adopt an existing solution, or build your own? [when a real alternative exists]
  🟢 Pass: picks one explicitly, with a reason
  🔴 Red flag: defaults to building without comparing

Q — If building your own, why is it better? [choosing to build — web verify]
  🟢 Pass: names the specific shortcoming of the mature option AND how yours fixes it
  🔴 Red flag: "simpler" / "fits us better" with no evidence

Q — Is there test coverage protecting what you will touch? [changing existing code]
  🟢 Pass: tests cover this area, runnable and green — a real safety net exists
  🔴 Red flag: wants to change battle-tested code with no tests (solid tests are the precondition for safe change)

Q — Target structure + steps, and how do you keep it behaviour-preserving? [restructuring]
  🟢 Pass: a clear target shape AND an incremental step plan AND leans on tests, adding no new functionality mid-way
  🔴 Red flag: "I'll restructure as I go" / sneaks in logic changes along the way

Q — Blast radius + red lines. [always]
  🟢 Pass: lists callers/modules affected (codegraph) AND names what must NOT change
  🔴 Red flag: "just this one spot, nothing else" / "internal only"

### Common Exit

- 🟢 Pass → continue
- Vague → push once for specificity
- 🟡 Can't answer → label "unverified premise", write to Open Questions, don't block
- All unanswerable → "I won't block you. But if things go wrong halfway,
  these are the first premises to be doubted. They go in the plan doc. Continue?"

---

## Step 3 — Drive the Conversation

NOT a checklist. One question at a time. Direction determined by the previous answer.
The diagnostic questions from Step 2 are the spine; this step is the rules for HOW you ask.
Narrowest Wedge is defined in the plan doc; the rest goes into the backlog conversationally —
no further splitting step exists.

### 3.1 Interaction Modes

Use the same interaction modes as Step 2's Question Format (## Question Format

Every question follows this structure. Do not skip any section.

### Evidence Standard

Each question must define:

- **🟢 Pass**: what a specific, evidence-backed answer looks like
- **🔴 Red flag**: what a vague, hand-waving, or unverified answer looks like
- **🟡 Unverified premise**: user cannot answer → label it, DO NOT block. Write into Open Questions.

### Example (BAD vs GOOD)

Every question must include concrete BAD and GOOD examples showing the difference
between a weak answer (accepted without challenge) and a strong one (specific,
evidence-backed, pushed deeper).

```
[Example]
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
- Do not ask more questions than the printed diagnostic questions that apply to this work. already
defines them). This step provides only the STOP CONDITIONS (3.2) — the HOW of asking
already lives in Step 2.

### 3.2 Stop Conditions

- Every relevant angle is covered (or 🟡-labelled)
- User says "that's enough, let's make a plan"
- Proactively: "We still haven't covered X and Y. Discuss now or proceed to solutions?"

---

## Step 4 — How To Do It

How this step runs depends on whether this work has genuine design alternatives — judge that
from the work itself, not from a pre-judged label:

**The work has real alternatives** (typically a new capability where the shape is still open and
several defensible directions exist) — produce them; this is where the decision is made:
B1. Cost of status quo
B2. Smallest independently verifiable unit
B3. Top risks
B4. 2-3 approaches, each with: source / precedent / known issues. Anchor the spread at two poles:
    one **minimal viable** (smallest diff, ships fastest) and one **ideal architecture** (best
    long-term); an optional third can be a creative/lateral take.
B5. State a **recommendation** with a one-line reason, then let the user pick (direction choice —
    implementation alternatives live in the autoplan Concerns). A clear winner is still a choice
    the user makes, not one you make for them.

**Machine gate (alternatives case):** fewer than 2 approaches → stop.
  "I only thought of 1 approach. Think of at least one more: the opposite direction,
  or the simplified version. Two side by side lets you see the difference."
  0 approaches → return to B4.

**There is genuinely one sound path** (a bug has one root-cause fix; a refactor has one target
structure) — do NOT force 2-3 alternatives. State the single path as the Recommended Approach,
SAY WHY it is the only sound one, note the cost of status quo + top risks, and still confirm it
with the user in Step 5.

---

## Step 5 — User Sovereignty

5.1 Use AUQ format. Restate understanding: problem / direction / smallest
    verifiable unit / risks / chosen approach / what is out of scope.
    "Correct? How will you know it's done right? What can't I touch? What dependencies
    aren't ready yet?"

5.2 (Optional) outside voice — second opinion before finalizing:

## Outside Voice — Independent Challenge

After the review section completes, run one challenge pass with an independent
context. A second pair of eyes scans everything — not a re-run of the review.

When unavailable, do not stop — continue.

**Choose one voice (run only one):**
`bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts probe` → exit 0 = Codex available.
- Codex available → run Codex:
  `<prompt> | bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts run review`
  (Bash timeout 300000). The output is JSON — extract `agent_text` and paste
  it under `CODEX SAYS:`. If `status` is not "ok", treat as unavailable.
  `source = "codex"`.
- Codex unavailable (probe exit != 0 / error / timeout) → fall back to a Claude
  subagent (Agent tool, foreground, fresh context), same prompt.
  Paste results under `OUTSIDE VOICE (Claude subagent):`. `source = "claude"`.
- Both unavailable → "Outside voice unavailable, continuing." `source = "unavailable"`.

Challenge prompt: find what the review missed — implicit assumptions that survived
review, over-complexity, feasibility risks taken for granted, missing dependencies,
and even whether this should be done at all. Direct, brief, no flattery.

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

---

## Step 6 — Write (all side effects live here; products = the folder + plan.md)

## Plan Sections

plan.md is the living design doc: /plan writes the initial version,
and downstream reviews — plan-review, arch-review, autoplan — edit its body directly
when they find problems, rather than routing back to /plan. There is no supersede
mechanism and no frontmatter. Reviews also append a `## REVIEW REPORT` section
(delete-old-write-new).

### Section Order (all 12 ALWAYS present — empty ones say "none", never omit a heading)

| # | Section | Content Source | Consumer |
|---|---------|---------------|----------|
| 1 | Problem Statement | Step 0+1 full picture + Step 3 goals/non-goals merged into the narrative | LLM (autoplan/case/implement) |
| 2 | Status Quo | Step 1 — the concrete current behavior/workflow that exists today | LLM (autoplan/arch-review) |
| 3 | Existing Architecture | Step 1.5 — changing/restructuring existing code: deep read; a fresh capability: the surrounding hook-up points it will attach to (not a full deep read) | LLM (arch-review) |
| 4 | Premises | Step 2+3, each marked ✅ confirmed / ⚠️ revised / ❌ rejected | autoplan premise gate (hard: ≥1 confirmed) |
| 5 | Cross-Model Perspective | Step 5.2 outside voice (Codex/subagent) independent read; "none — second opinion not run" if it didn't run | LLM (autoplan) |
| 6 | Constraints | Step 3+5, prose constraints + red lines (no numbering scheme) | LLM (implement/review) |
| 7 | Narrowest Wedge | Step 4 — the smallest independently shippable slice; | LLM (case) |
| 8 | Approaches Considered | Step 4 — `### Approach A/B`, each with source/precedent/known-issues. ≥2 when the work has real alternatives (minimal-viable + ideal-architecture poles); 1 when there is one sound path, say why | LLM (implement) |
| 9 | Recommended Approach | Step 4 — the one selected, stated on its own | LLM (implement) |
| 10 | Risks & Drawbacks | Step 3+4 | LLM (implement/review) |
| 11 | Dependencies | Step 3 — blockers/prerequisites; "none" if there are none | LLM (implement) |
| 12 | Open Questions | Step 2 (🟡 unverified premises) + Step 3 (dynamic asked but unsettled); "none" if all settled | Human reference |

Acceptance criteria are NOT a doc section: per-plan case produced by
case ARE the acceptance standard (so there is no Success Criteria section).
Hard-consumed section: Premises. The rest are prose for LLM and human readers.
Every heading is ALWAYS present — a section with nothing to say writes "none"
(a missing heading is ambiguous: "nothing here" vs "forgot it").

### Write Rules (write → review; fail ⇒ delete)

- Create a new plan.md under ~/.parax/projects/<slug>/ (Step 6.1)
- Write `plan.md` directly INSIDE the plan folder (`plan.md` is the full path to the
  plan file). Then Read plan.md and verify all 12 required `## ` sections are present
  and non-empty — the LLM checks structure, no programmatic validator.
- Once verified and the user approves, plan.md
  is the living design doc — reviews edit its body directly to fix problems.
- Downstream reviews (plan-review, arch-review, autoplan) edit the plan body as
  needed AND append a single `## REVIEW REPORT` section at the end of the file
  (delete-old-write-new). /plan itself can also edit the plan in subsequent runs.
- Fail path: validation never passes (max 3 tries) or the user walks away →
  delete plan.md + the folder, zero traces. Any plan.md that survives is validated

### 6.1 Plan id + flat file

The plan is keyed by the git branch you are on (the branch is read, never invented).
Generate the plan id and write the file:

```bash
branch=$(git branch --show-current)
user=$(git config user.name)
branch_safe=$(echo "$branch" | bun -e "const {sanitizeBranch}=require('${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts');process.stdout.write(sanitizeBranch(process.argv[1]||''))" "$branch")
user_safe=$(echo "$user" | bun -e "const {slugify}=require('${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts');process.stdout.write(slugify(process.argv[1]||''))" "$user")
ts=$(date +%Y%m%d-%H%M%S)
plan_id="${user_safe}-${branch_safe}-plan-${ts}"
plan_file="$HOME/.parax/projects/<slug>/${plan_id}.md"
```

The plan id format is `{USER}-{BRANCH}-plan-{YYYYMMDD}-{HHMMSS}`.
On `main`? The plan keys to `main` — allowed, but several plans on main pile up
together; be on a feature branch if you want each requirement keyed apart.

### 6.2 Write plan.md → validate

Write the plan directly at `$plan_file` (a flat file in the project directory — NOT
a bare `plan.md` in the cwd). There is NO frontmatter — the file starts with an optional
`> Continues: <OLD-PLAN-ID>` lineage line (only when this plan was spawned from Related
Plan Discovery's "Build on" choice), then `## Problem Statement`. Reviews and /plan
itself can edit any section directly in place; there is no supersede mechanism — one
file, edited over time.

Validate (LLM-read, not script-enforced — there is no programmatic validator):
Read the plan file, verify all 12 required ## sections are present and non-empty.
- **pass + user's explicit nod** → done. The plan file is the living design doc;
  downstream reviews edit its body AND append a `## REVIEW REPORT` section at the
  end (delete-old-write-new).
- **fail** → fix the plan file per the missing/empty sections, re-validate.
  **Max 3 attempts.** Still failing after 3 → tell the user "couldn't pass
  structure validation in 3 tries (likely a generation issue) — here are the
  errors", delete the plan file.
- **user walks away** → delete the plan file, exit with zero traces.

### 6.3 Log the plan record to the journal

Once the plan file is validated, append one record to the project journal so
downstream skills can detect the plan's existence:

```bash
echo '{"type":"plan","ts":"<ISO-8601>","status":"clean","commit":"<short-sha>","discovery_ran":true}' | bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-journal.ts write <slug>
```
  (add `"continues":"<old-plan-id>"` only for Build-on; omit `discovery_ran` only if search was skipped)

- `status` is always `clean` here (a plan file exists; this is not a review verdict).
- If this plan continues a prior one (user chose "Build on" in Related Plan Discovery),
  add `"continues":"<old-plan-id>"` to the record. Omit the field when this is a fresh
  plan — the field is optional and backward-compatible.
- **Always** add `"discovery_ran":true` if the Related Plan Discovery search
  was attempted (Step 0 search ran, regardless of whether it found matches).
  This includes "first plan ever" (the `[ ! -d "$plan_dir" ]` check IS the discovery
  attempt — it found nothing because there is nothing yet). Omit only if discovery
  was genuinely skipped (e.g. rg AND grep both unavailable, search aborted).
  Downstream skills can read this from `journal.ts status` → `entries[]` array,
  find the `type:"plan"` entry, and check `discovery_ran`.
- Log fails after one retry → note it and continue; the plan.md still stands, the record
  can be re-logged. Do NOT delete the plan over a journal-write failure.

### 6.4 (Optional) Learnings

Only if this session produced a durable insight (see Capture learnings below).

### 6.5 Exit

plan.md is validated and the plan record is logged.

## Next Steps (suggest + stop — never auto-invoke)

Before presenting, read the output preference:
`bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-config.ts get explain_level` → `default` | `terse`
(terse = trim the prose to the bare options).

Present the matching options via AskUserQuestion, then STOP and let the user pick.
Do NOT run the next skill yourself.

plan.md is ready for review. Offer:
- 1) /autoplan — one-shot, runs plan-review + arch-review (recommended)
- 2) /plan-review — standalone foundational review
- 3) /arch-review — standalone technical review
- 4) Not now — plan.md waits until you're ready.

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts log <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
