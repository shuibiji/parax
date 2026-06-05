---
name: codex
version: 1.0.0
description: |
  Second-opinion adapter over the external Codex CLI. Three modes: review (diff
  review with pass/fail), challenge (adversarial), consult (open Q&A). Also the
  engine behind _Outside voice (optional)_: dual-voice challenge via the codex skill (src/codex + src/outside-voice). codex down → single voice, do not halt. Consensus DISAGREE → ask the user; never auto-applied. that plan/review/autoplan inject.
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
Resolve the project slug ONCE at entry: `slug=$(bun ${CLAUDE_PLUGIN_ROOT}/src/bin/sf-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)")` and reuse it for every per-project store path (profile/timeline/learnings under projects/{slug}/).
Voice: lead with the point, concrete, no AI-vocab. Completion status: DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT.
Routing: pipeline DAG + gate order owned by src/routing.ts. On high-risk ambiguity, stop and ask (2-3 options).
Routing setup (first run, once per project): if the project root CLAUDE.md has no `## Skill routing` AND no marker file `~/.strictest-father/projects/{slug}/routing-declined` exists, offer (AskUserQuestion) to add the routing block — on accept append `bun ${CLAUDE_PLUGIN_ROOT}/src/bin/sf-routing.ts` output to ./CLAUDE.md (optionally git add+commit), on decline `touch` the marker. Skip silently if already present or declined.
Context recovery: on resume, read recent timeline + profile + design docs. AskUserQuestion = decision brief.
<!-- /PREAMBLE -->

A second-opinion adapter, not a pipeline phase. Wraps the Codex CLI for an
independent read. Present findings verbatim, do not summarize.

## Step 0 — Probe (`src/codex.ts.probe`)
Binary present + authenticated (`codex login status`, not `auth check`) + version not known-bad.
- Standalone `/codex` and unavailable → stop, advise install (`npm i -g @openai/codex`) / `codex login`.
- Invoked as _Outside voice (optional)_: dual-voice challenge via the codex skill (src/codex + src/outside-voice). codex down → single voice, do not halt. Consensus DISAGREE → ask the user; never auto-applied. and unavailable → degrade to Claude subagent only; do NOT halt the caller.
- known-bad version → warn, non-blocking.

## Step 1 — Mode (default consult)
review → independent diff review with pass/fail · challenge → try to break the code ·
consult → open question.

## Step 2 — Invoke + present
`src/codex.ts.invoke` (codex exec, with the "do not read skill files" guard prefix). Present
output verbatim.

## Step 3 — As _Outside voice (optional)_: dual-voice challenge via the codex skill (src/codex + src/outside-voice). codex down → single voice, do not halt. Consensus DISAGREE → ask the user; never auto-applied.
codex result + an independent Claude subagent → consensus table (`src/outside-voice.buildConsensus`):
both agree = CONFIRMED; differ = DISAGREE → asked item by item. User sovereignty — never auto-applied.
Each model runs once; DISAGREE does not trigger another round.
