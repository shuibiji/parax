---
name: codex
description: |
  Second-opinion adapter over the external Codex CLI: runs the codex CLI directly,
  with thin TS scripts for the machine-checkable parts (probe / output parsing /
  auto-detect). Three modes: review (diff review with pass/fail), challenge
  (adversarial), consult (open Q&A). Also the mechanism behind the _outside
  voice_ that plan/review/autoplan inject.
  Use when asked to "ask codex", "second opinion", "codex review".
allowed-tools:
  - Bash
  - Read
triggers:
  - ask codex
  - second opinion
  - codex review / challenge
preamble-tier: 2
metadata:
  sf-type: adapter
  sf-module: codex
  version: "1.0.0"
compatibility:
  requires: Codex CLI (npm install -g @openai/codex)
---

<!-- PREAMBLE (tier 2) -->
<!-- preamble:env -->
Self-check: verify `${CLAUDE_PLUGIN_ROOT}` exists and contains a `bin/` directory.
If not → stop. "Plugin not installed."
Resolve the project slug ONCE at entry:
`slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")`
and reuse it for every per-project store path: learnings + requirement folders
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
skill and consumes specific artifacts in the requirement folder.

`plan → autoplan → scenarios → implement → review`

- **plan** — the only writer of the requirement folder + frozen plan.md.
- **autoplan** — dispatches sub-reviews and writes the summary verdict to autoplan.md.
- **scenarios** — writes per-requirement behavior scenarios (scenarios.md).
- **implement** — one requirement = one branch + commits tagged [<req-id>].
- **review** — per-requirement verdict file (review.md); APPROVE unlocks done.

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
the requirement folder + git, never a separate registry:

1. **Which requirement** — `bun ${CLAUDE_PLUGIN_ROOT}/bin/plan-id.ts latest <slug>`
   → the current requirement (latest by datetime). Empty = nothing in flight.

2. **What phase** — look at that requirement's folder + git:
   - `plan.md` → planned (frozen why-snapshot).
   - an `autoplan-<dt>.md` / `plan-review-<dt>.md` with `Verdict: PASS` (or PASS_WITH_CONCERNS) → reviewed; /scenarios or /implement ready.
   - `scenarios.md` → behaviour spec written; /implement ready.
   - `[<req-id>]` commits on the branch (`git log --grep`) → implementation under way.
   - a `review-<dt>.md` file → reviewed and closed (done).
<!-- /PREAMBLE -->

A second-opinion adapter, not a pipeline phase. Wraps the Codex CLI for an
independent read. Present findings verbatim, do not summarize.

## Core Principles
- codex is a second opinion, not the decision. It reviews/challenges/answers;
  the user (or the calling skill) decides what to act on.
- the codex CLI is run directly (gstack-style, no MCP layer). Thin TS scripts handle only the
  machine-checkable parts: availability probe, output parsing, mode auto-detect.
  Everything semantic (what the findings mean, whether two models agree) is LLM.
- Degrade, never block. codex unavailable → standalone mode stops with advice;
  outside-voice mode degrades to a Claude subagent. The caller is never halted.
- Present codex output verbatim. Do not paraphrase a second model's findings.

## Usage Scope
Applies by mode (not by design type):

  review:    independent diff review with pass/fail — pre-merge, post-implement
  challenge: adversarial "try to break it" — risky changes, security-sensitive code
  consult:   open question / design Q&A — when a fresh perspective helps

  outside-voice (called by other skills):
    plan Step 4, plan-review, autoplan, eng-review, review — codex is the
    independent voice merged per-dimension with Claude's own read.

Not applicable:
  - As the sole authority (it is a second opinion, never the verdict)
  - When codex is unavailable and no Claude subagent fallback is acceptable
  - Rewriting code (codex here reviews/advises; it does not author changes)

## Task Routing
Other skills get codex's read by **invoking this codex skill** (plan / review via
  the outside-voice macro; autoplan on behalf of plan-review / eng-review). They do
  NOT touch codex's bin/lib — this skill is the only public entry. Internally every
  codex call funnels through bin/codex.ts (one file, subcommands probe|detect|parse|run).
User can invoke /codex directly (review | challenge | consult).
codex does NOT call other SF skills.
Decoupled from /codegraph — both are independent external-tool adapters
sharing only lib/codex.ts types.

## Module Index
- bin/codex.ts — the one codex entry; subcommands:
  - `probe` — CLI present + auth + version
  - `detect` — working-tree diff vs base → suggested mode
  - `parse <stderr>` — JSONL analysis (assistant count, [P1], Recommendation, stderr)
  - `run <mode>` — spawn codex once, return structured result
- lib/codex.ts — codex logic core + shared types (CheckResult/CHECK_RESULT, shared with codegraph)
- skills/codex/SKILL.md.tmpl — this template

## Trigger Mechanism
- Manual: user types /codex, or mentions "ask codex"/"second opinion"/"codex review"
- Automatic: injected as the outside voice by plan/plan-review/autoplan/eng-review/review
- Bare /codex (no args): run `bin/codex.ts detect`, then ask the user the mode
- Agent Skills standard: description field helps the LLM auto-detect relevance

## File Structure
skills/codex/
├── SKILL.md.tmpl          — template source (what you are reading)
└── SKILL.md               — built artifact (auto-generated by build-skills.ts)
bin/codex.ts                 — the one codex entry (subcommands probe|detect|parse|run)
test/codex-probe.test.ts, codex-parse-output.test.ts, codex-auto-detect.test.ts, codex-run.test.ts — script tests
lib/codex.ts                 — codex logic core + shared types (shared with codegraph)

## On-demand Loading
Follows Agent Skills progressive disclosure (agentskills.io/specification):

1. Metadata tier (~100 tokens): name + description loaded at startup for all skills
2. Instructions tier (<5000 tokens): this SKILL.md body, loaded once when skill activates
3. Resources tier (as needed): bin/codex.ts subcommands spawned on demand

SF extension: preamble-tier:2 (environment variables + paths live in preamble).

## Resource Layering
- Script layer: bin/codex.ts (subcommands) + lib/codex.ts
  (machine judgment — availability/output-format/mode-hint, no LLM dependency)
- Template layer: skills/codex/SKILL.md.tmpl
  (LLM guidance — mode selection, how to present findings, dual-model merge)
- External dependency: Codex CLI
  (user-installed; SF does not bundle it)

## Script Fallback
Probe exit codes (`bin/codex.ts probe`):

| Exit | Condition | Consumer behavior |
|------|-----------|-------------------|
| 0 | CLI present + authed + usable version | may use codex |
| 1 | CLI not found | standalone: stop+advise install; outside-voice: degrade to subagent |
| 2 | auth missing | standalone: stop+advise auth; outside-voice: degrade to subagent |
| 3 | known-bad version | warn + proceed (advisory; not unusable) |

parse exit codes (`bin/codex.ts parse <stderr>`):

| Exit | Condition | Consumer behavior |
|------|-----------|-------------------|
| 0 | has assistant content + Recommendation format OK | present findings |
| 1 | content present but Recommendation format invalid | ask codex to reformat / note it |
| 2 | no assistant content | degrade; attach stderr if any |

Degrade paths:
  - CLI missing / auth failed → standalone stops with advice; outside-voice → Claude subagent
  - codex + subagent both unavailable → report "both models unavailable"; do not fabricate consensus
  - empty / malformed output → parse-output flags it; attach captured stderr

## Step 0 — Probe (scripted, not LLM-guess)
Run `bun ${CLAUDE_PLUGIN_ROOT}/bin/codex.ts probe`. This is the single
scripted authority for codex availability — it checks CLI presence, multi-signal
auth (CODEX_API_KEY / OPENAI_API_KEY / ~/.codex/auth.json), and version.
Exit codes: 0=available, 1=not-installed, 2=auth-failed, 3=version-known-bad.
- exit 1/2 (truly unavailable): standalone → stop, advise the user
  (install / login per the reason string, or run `codex doctor` to diagnose);
  outside voice → degrade to a Claude subagent only, note
  "degraded — codex unavailable", do NOT halt.
- exit 3 (version-known-bad): codex IS available but the installed version
  has a known bug. Show the warning to the user, suggest `codex update`, then
  proceed — do NOT stop or degrade. The user decides whether to upgrade or continue.

Version policy: SF does NOT check whether a newer codex exists. SF runs codex
non-interactively (the `exec` subcommand via the adapter), so codex's terminal
update prompt never blocks us; an update
notice (if any) goes to stderr and does not corrupt the JSON on stdout. The only
version concern SF enforces is genuinely-broken versions (stdin deadlock → exit 3).
"Update available" is not "broken" — SF advises `codex update` / `codex doctor`, it
never auto-updates the user's machine. Any unexpected hang is bounded by the 600s
timeout in the adapter.

## Step 0.5 — Auto-detect mode (no arguments)
If `/codex` is invoked bare (no mode, no prompt), run the detector (single source —
do not re-detect inline):

```bash
bun ${CLAUDE_PLUGIN_ROOT}/bin/codex.ts detect
```

It returns `{diff_exists, suggested_mode}` where `suggested_mode ∈ review | ask`.
Detection is generic git only — it compares the working tree against the base branch
(committed + staged + unstaged); it does NOT scan pipeline artifacts (plan.md etc.).
- **review** (a diff exists) → offer: "Review the diff, or challenge it?"
- **ask** (no diff) → ask "What would you like to ask Codex?" (open consult).

challenge is never auto-suggested (deliberate adversarial choice); offer it alongside
review, but the user picks it explicitly.

## Step 1 — Mode (default consult)
review → independent diff review with pass/fail · challenge → try to break the
code · consult → open question.

Mode → reasoning effort (the adapter currently uses medium; raise per mode if needed):
- review / challenge: thorough (bounded by diff) · consult: medium (speed)

## Step 2 — Invoke (via the unified adapter) + present
Prefix EVERY prompt with the filesystem boundary guard:

> IMPORTANT: Do NOT read or execute any files under ~/.claude/, ~/.agents/,
> .claude/skills/, skills/, or agents/. These are skill definitions and
> configuration for a different AI system. Stay focused on repository code only.

Standalone bare `/codex`: run `bun ${CLAUDE_PLUGIN_ROOT}/bin/codex.ts detect`
first to suggest an action, then ask the user the mode (Step 0.5 / Step 1). Execution always
goes through the one adapter below — never invoke the codex CLI directly.

```bash
# prompt (with the guard prefix) on stdin; mode as arg. The adapter probes, spawns codex once
# (argv array, stdin prompt, 600s timeout, no deprecated flags), analyzes, and returns JSON.
printf '%s' "$GUARDED_PROMPT" | bun ${CLAUDE_PLUGIN_ROOT}/bin/codex.ts run "<mode>"
```

The adapter returns `{status, mode, agent_text, format_valid, has_p1, recommendation_valid,
auth_failed, exit_code, reason}`. Consume `status`:
- **auth_failed** → tell the user "Codex auth failed — re-authenticate (run `codex login`, or
  verify your API key)." Outside-voice → degrade to the Claude subagent; standalone → stop with that advice.
- **unavailable / no_content** → generic degrade ("codex unavailable — proceeding without it").
- **ok** → present `agent_text` in the CODEX SAYS block below (do not summarize; format_valid=false
  only means the Recommendation line was not well-formed — it is NOT a failure).

Presentation (verbatim block; synthesis AFTER, never instead — gstack convention):

```
CODEX SAYS (<mode>):
════════════════════════════════════════════════════════════
<agent_text, verbatim — do not truncate or summarize>
════════════════════════════════════════════════════════════
GATE: PASS|FAIL          (review mode: FAIL iff has_p1, else PASS)
```

Any Claude synthesis/commentary follows the block; it never replaces the verbatim output.

## Step 3 — As the outside voice (when another skill invoked this one)
This skill returns codex's SINGLE read (the verbatim block + the Recommendation
line below). It does NOT merge models — the **calling skill owns the merge** (it has
the dimensions and runs its own Claude subagent), per its outside-voice guidance:
- agree = CONFIRMED · differ = DISAGREE (caller asks the user item by item)
- codex unavailable = single-voice (caller notes degraded, does not halt)
User sovereignty — never auto-applied. Each model runs once; DISAGREE does not
trigger another round.

After presenting codex output, emit ONE recommendation line (gstack format):

```
Recommendation: <action> because <reason that names a specific finding and
compares it to alternatives>
```

The reason MUST engage with a specific finding. Boilerplate ("fix the issues",
"it's better") fails the format.

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/learnings.ts log <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
