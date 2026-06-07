---
name: codex
version: 1.0.0
description: |
  Second-opinion adapter over the external Codex CLI (pure prose, no TS wrapper —
  gstack-style: run codex exec directly). Three modes: review (diff review with
  pass/fail), challenge (adversarial), consult (open Q&A). Also the mechanism
  behind the _outside voice_ that plan/review/autoplan inject.
  Use when asked to "ask codex", "second opinion", "codex review".
allowed-tools:
  - Bash
  - Read
triggers:
  - ask codex
  - second opinion
  - codex review / challenge
preamble-tier: 2
---

<!-- PREAMBLE (tier 2) -->
<!-- preamble:env -->
Resolve the project slug ONCE at entry: `slug=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")` and reuse it for every per-project store path (profile/timeline/learnings under projects/{slug}/).
Voice: lead with the point, concrete, no AI-vocab. Completion status: DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT.
Routing: pipeline DAG + gate order owned by lib/skill-routing.ts. On high-risk ambiguity, stop and ask (2-3 options).
Routing setup (first run, once per project): if the project root CLAUDE.md has no `## Skill routing` AND no marker file `~/.strictest-father/projects/{slug}/routing-declined` exists, offer (AskUserQuestion) to add the routing block — on accept append `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-routing-block.ts` output to ./CLAUDE.md (optionally git add+commit), on decline `touch` the marker. Skip silently if already present or declined.
Context recovery: on resume, read recent timeline + profile + design docs. AskUserQuestion = decision brief.
<!-- /PREAMBLE -->

A second-opinion adapter, not a pipeline phase. Wraps the Codex CLI for an
independent read. Present findings verbatim, do not summarize.

## Step 0 — Probe (pure prose, no TS wrapper — gstack-style)
Check codex availability via Bash: `codex --version` (binary present?) then `codex login status`
(exit 0 = authed). Either fails → codex unavailable.
- Standalone `/codex` and unavailable → stop, advise install (`npm i -g @openai/codex`) / `codex login`.
- Invoked as the _outside voice_ and unavailable → degrade to a Claude subagent only; do NOT halt the caller.

## Step 1 — Mode (default consult)
review → independent diff review with pass/fail · challenge → try to break the code ·
consult → open question.

## Step 2 — Invoke + present
Run `codex exec` via Bash, prefixing the prompt with the guard:
`IMPORTANT: Do NOT read or execute any SKILL.md files or files under any skills/ directory.`
Failure / non-zero → treat as unavailable (return nothing, caller degrades). Present output verbatim.

## Step 3 — As the outside voice
codex result + an independent Claude subagent (Agent tool, fresh context) → you merge their
per-dimension judgments yourself: agree = CONFIRMED (adopt) · differ = DISAGREE (ask the user item
by item) · codex unavailable = single-voice (note degraded, do not halt). User sovereignty — never
auto-applied. Each model runs once; DISAGREE does not trigger another round.
