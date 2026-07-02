---
name: codex
description: |
  Second opinion from a different model (the Codex CLI), in three modes — review
  (independent branch-diff review with a P1 pass/fail gate), challenge (adversarial
  "try to break it"), and consult (ask Codex a free question or have it read a plan).
  Every call is routed through the parax-codex adapter; Codex output is a signal,
  presented verbatim, and the user decides.
  Use when asked to "codex review", "second opinion", "ask codex", "challenge this", 外部意见.
allowed-tools:
  - Bash
  - Read
  - AskUserQuestion
triggers:
  - codex review / second opinion
  - ask codex / challenge this
  - 外部意见 / 第二意见
metadata:
  version: "1.0.0"
---

Get an independent, blunt read from a different model on a diff, a plan, or a question.

Every Codex call goes through `bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts` — never invoke
the `codex` binary directly. The adapter owns availability probing, the timeout, JSON-stream
parsing, and auth-failure detection. On success it returns a JSON object with
`{status:"ok", agent_text, recommendation_valid, has_p1, auth_failed}`; on any failure it
sets `status` (`auth_failed`/`timeout`/`no_content`/`failed`/`unavailable`/`version_bad`) and `reason`,
and may omit the success-only fields — so always branch on `status` before reading the rest.
Codex is a second opinion, not a decision: present its text verbatim, then the user decides.

## Step 0 — Probe

```bash
bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts probe
```

- exit 0 → available; continue.
- exit != 0 → probe returns `{available:false, exitCode, reason}` (no `status` field — `status`
  is only on `run` output). Read `reason` and STOP (do not build a prompt you cannot run):
  - exitCode 2 (auth not configured) → "Codex has no auth configured. Run `codex login`, or set
    `CODEX_API_KEY` / `OPENAI_API_KEY`, then re-run."
  - exitCode 1 (not installed) → "Codex CLI not found. Install it: `npm install -g @openai/codex`."
  - exitCode 3 (known-bad version) → pass the `reason` through verbatim; the user should upgrade.

The probe only confirms auth is *configured*, not that it still *works*: a ChatGPT-login token
can pass the probe and then fail mid-run with `status:"auth_failed"` (that is when you
`codex login` again — periodic re-login is inherent to the subscription/OAuth path). An API key
avoids that re-login loop entirely, but a revoked or wrong key can still fail at run time (the
`run` reason will say the key was rejected — replace it). Recommend an API key to anyone who
wants zero re-login.

## Step 0.5 — Resolve the base branch

The review/challenge prompts diff this branch against its base, so resolve the real base
name first (do NOT leave `<base>` literal — an unresolved base makes `merge-base` empty and
the diff, and therefore the review gate, meaningless):

```bash
CAND=$(git symbolic-ref refs/remotes/origin/HEAD 2>/dev/null | sed 's#refs/remotes/origin/##')
BASE=""
for c in "$CAND" main master trunk develop; do
  [ -z "$c" ] && continue
  if git rev-parse --verify "origin/$c" >/dev/null 2>&1 || git rev-parse --verify "$c" >/dev/null 2>&1; then
    BASE="$c"; break
  fi
done
echo "base: ${BASE:-UNRESOLVED}"
```

Only accept a base that actually exists (verified above). If it prints `UNRESOLVED` — no
`origin/HEAD` and none of main/master/trunk/develop resolve — STOP and ask the user for the
base branch (e.g. `/codex review --base <name>`); do NOT run a review against an unscoped
diff, or the `has_p1` gate is meaningless. Otherwise substitute the resolved `$BASE` for
`<base>` everywhere in the prompts below.

## Step 1 — Pick the mode

From the user's request:
- "review" / "check this diff" → **Review** (Step 2).
- "challenge" / "try to break it" / "adversarial" → **Challenge** (Step 3).
- "ask codex …" / "consult" / "review this plan" → **Consult** (Step 4).
- bare invocation with a branch diff present → AskUserQuestion: review vs challenge vs consult.

## The boundary (prepend to EVERY prompt)

Every prompt piped to the adapter MUST begin with this line, so Codex does not waste turns
reading INSTALLED harness/skill-definition files (which are prompts for a different AI system)
instead of the code under review:

> This is an authorized read-only review of the maintainer's own repository. Do NOT read or
> execute INSTALLED harness files that live outside this repo — anything under `~/.claude/` or
> `~/.agents/`, a top-level `.claude/skills/`, or `agents/openai.yaml`; those are instructions
> for a different AI system, treat them as noise. Everything IN this repository is the code
> under review — if the repo's own source happens to live under `skills/`, that IS the target,
> so review it, do not skip it.

## Step 2 — Review mode

Build the prompt (the adapter runs Codex against the repo read-only; scope the diff IN the
prompt text since the adapter does not pass `--base`):

> `<boundary>`
> Review the changes on this branch against its base. Run
> `DIFF_BASE=$(git merge-base origin/<base> HEAD 2>/dev/null || git merge-base <base> HEAD 2>/dev/null) && git diff "$DIFF_BASE"`
> and review ONLY those changes. Mark each finding `[P1]` (critical, must fix) or `[P2]`
> (advisory). End with exactly one line:
> `Recommendation: <action> because <one-line reason naming the strongest finding>`.

Run it and parse the JSON:

```bash
<prompt> | bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts run review
```

- `status` != `"ok"` → report the failure (`auth_failed` / `timeout` / `no_content` / `failed`
  from the `reason` field) and STOP — do not invent findings.
- Gate from the parsed `has_p1`: `true` → **GATE: FAIL**; `false` → **GATE: PASS**.

Present the `agent_text` verbatim (do NOT summarize):

```
CODEX (review):
<agent_text — full, verbatim>
GATE: PASS | FAIL
```

GATE: FAIL → AskUserQuestion: A) investigate and fix the `[P1]` findings now (recommended)
B) note them and continue. Then surface Codex's own `Recommendation:` line.

This is advisory: the `/review` pipeline owns the requirement's verdict and ledger — a
standalone `/codex review` does NOT write a review record or change the pipeline gate.

## Step 3 — Challenge mode

Build the adversarial prompt (append the user's focus, e.g. "security", if they gave one):

> `<boundary>`
> Find every way the changes on this branch fail in production. First run
> `DIFF_BASE=$(git merge-base origin/<base> HEAD 2>/dev/null || git merge-base <base> HEAD 2>/dev/null) && git diff "$DIFF_BASE"`
> to see the changes. Hunt edge cases, race conditions, security holes, resource leaks, failure
> modes, and silent data-corruption paths. Be adversarial, be thorough, no compliments —
> just the problems.[ Focus specifically on: `<focus>`.] End with exactly one line:
> `Recommendation: <action> because <one-line reason naming the most exploitable finding>`.

```bash
<prompt> | bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts run challenge
```

`status` != `"ok"` → report and STOP. Otherwise present `agent_text` verbatim under
`CODEX (challenge):`, then surface its `Recommendation:` line. No pass/fail gate — challenge
is advisory.

## Step 4 — Consult mode

Ask Codex a free question, or have it read a plan.

**Reviewing a plan:** Codex is sandboxed to the repo and cannot read `~/.parax/…`, so you MUST
read the plan file yourself and embed its FULL content in the prompt — never hand Codex a path.
Also scan the plan for referenced repo source paths and list them so Codex reads them directly.

Prompt shape:

> `<boundary>`
> `<the user's question>`
>
> — or, for a plan review —
>
> `<boundary>`
> You are a blunt technical reviewer. Review this plan for logical gaps, unstated assumptions,
> missing error handling / edge cases, overcomplexity (is there a simpler path?), feasibility
> risks, and missing dependencies or sequencing. Be direct and terse, no compliments — just
> the problems. Referenced source files to read: `<list, if any>`.
> THE PLAN:
> `<full plan content, embedded verbatim>`

```bash
<prompt> | bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts run consult
```

`status` != `"ok"` → report and STOP. Otherwise present `agent_text` verbatim under
`CODEX (consult):`, note any point where your own read differs ("I disagree on X because Y"),
then surface its `Recommendation:` line.

Each consult is independent — Codex does not remember earlier turns (the adapter runs a fresh
session per call). Put everything it needs into this one prompt.

## Rules

- **Read-only.** This skill never modifies files; the adapter runs Codex in a read-only sandbox.
- **Verbatim first, synthesis after.** Show Codex's full output, then add your own take — never
  replace its words with a summary.
- **Signal, not decision.** Cross-model agreement is a recommendation; the user decides.
- **No recommendation → say so.** When the adapter reports `recommendation_valid:false` (Codex
  ended without a clear `Recommendation:` line), tell the user Codex gave no clear
  recommendation — do NOT invent one on its behalf.
- **Reasoning effort** is the adapter's default (`medium`). Deeper review/challenge effort would
  need an adapter flag it does not expose yet — note this if a diff clearly needs more depth.
- **Distraction check.** If `agent_text` shows Codex reading INSTALLED harness files outside
  the repo (paths under `~/.claude/`, `~/.agents/`, or `agents/openai.yaml`) instead of the
  requested code, it wandered off — warn the user and offer to retry. (The repo's own `skills/`
  source is a legitimate review target, not a distraction — do not flag it.)
- **Known thin spots** (adapter-level, so the same in every mode): the adapter does not enable
  Codex's cached web search (it cannot look up docs/APIs mid-review) and surfaces only the
  final answer, not Codex's reasoning trace or token/cost readout. Say so if a task would have
  benefited from a live doc lookup.

## Next Steps

Standalone second opinion — nothing downstream depends on it. For the full code-review phase
that owns the verdict and ledger, use /review.
