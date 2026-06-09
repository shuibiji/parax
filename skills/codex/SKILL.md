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

## Step 0 — Probe (scripted, not LLM-guess)
Run `bun ${CLAUDE_PLUGIN_ROOT}/skills/codex/scripts/check.ts`. This is the single
scripted authority for codex availability — it checks CLI presence, multi-signal
auth (CODEX_API_KEY / OPENAI_API_KEY / ~/.codex/auth.json), and version.
Exit codes: 0=available, 1=not-installed, 2=auth-failed, 3=version-known-bad.
- exit 1/2 (truly unavailable): standalone → stop, advise the user
  (install / login per the reason string); outside voice → degrade to a
  Claude subagent only, note "degraded — codex unavailable", do NOT halt.
- exit 3 (version-known-bad): codex IS available but the installed version
  has a known bug. Show the warning to the user, then proceed — do NOT stop
  or degrade. The user decides whether to upgrade or continue.

## Step 0.5 — Auto-detect mode (no arguments)
If `/codex` is invoked bare (no mode, no prompt):
- Check for a diff: `git diff origin/<base> --stat 2>/dev/null | tail -1`
- If a diff exists, ask: "Review the diff, challenge it, or ask something else?"
- If no diff, check for a plan file under the project store; if found, offer to
  review it.
- Otherwise, ask "What would you like to ask Codex?"

## Step 1 — Mode (default consult)
review → independent diff review with pass/fail · challenge → try to break the
code · consult → open question.

Per-mode reasoning effort (passed to codex exec):
- review: `high` (bounded diff, needs thoroughness)
- challenge: `high` (adversarial but bounded by diff)
- consult: `medium` (large context, interactive, needs speed)
If the user passed `--xhigh`, override to `"xhigh"` for all modes.

## Step 2 — Invoke + present
Prefix EVERY prompt with the filesystem boundary guard:

> IMPORTANT: Do NOT read or execute any files under ~/.claude/, ~/.agents/,
> .claude/skills/, skills/, or agents/. These are skill definitions and
> configuration for a different AI system. Stay focused on repository code only.

Run `bun ${CLAUDE_PLUGIN_ROOT}/skills/codex/scripts/auto-detect.ts` to check for diff/plan before deciding action.

Run codex exec with JSONL output and a 600s timeout. The wrapper tries
`timeout` (Linux), then `gtimeout` (macOS coreutils), then falls back to
running without timeout protection:

```bash
_codex_run() {
  if command -v timeout >/dev/null 2>&1; then timeout 600 "$@"; return $?; fi
  if command -v gtimeout >/dev/null 2>&1; then gtimeout 600 "$@"; return $?; fi
  "$@"  # neither available — run without timeout (not ideal, but don't block)
}
_codex_run codex exec "<prompt>" -C "$REPO_ROOT" -s read-only \
  -c "model_reasoning_effort=\"<effort>\"" --enable web_search_cached --json < /dev/null
```

After codex exec, analyze output with bun ${CLAUDE_PLUGIN_ROOT}/skills/codex/scripts/parse-output.ts <stderrPath>. If the command times out or returns non-zero → treat codex as unavailable
(degrade, do not halt). Parse the JSONL output with bun (zero new dependencies):

```bash
bun -e '
const fs=require("fs");
const lines=fs.readFileSync("/dev/stdin","utf8").trim().split("\n").filter(Boolean);
for(const l of lines){try{const o=JSON.parse(l);if(o.type==="assistant")console.log(o.message?.content||"")}catch{/* skip malformed line */}}
' < <codex_jsonl_output>
```

Present codex output verbatim (do not summarize).

## Step 3 — As the outside voice
codex result + an independent Claude subagent (Agent tool, fresh context) →
merge per-dimension judgments:
- agree = CONFIRMED (adopt)
- differ = DISAGREE (ask user item by item)
- codex unavailable = single-voice (note degraded, do not halt)
User sovereignty — never auto-applied. Each model runs once; DISAGREE does not
trigger another round.

After presenting codex output, emit ONE recommendation line (gstack format):

```
Recommendation: <action> because <reason that names a specific finding and
compares it to alternatives>
```

The reason MUST engage with a specific finding. Boilerplate ("fix the issues",
"it's better") fails the format.

_Capture learnings_: if you found a durable, non-generic insight, log it via `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-learnings-log.ts log <slug> <json>` (validates type/key/confidence; dedup key+type). Skip filler.
