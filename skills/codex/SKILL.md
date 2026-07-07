---
name: codex
description: |
  Second opinion from a different model (the Codex CLI), in three modes — review
  (independent branch-diff review with a P1 pass/fail gate), challenge (adversarial
  "try to break it"), and consult (ask Codex a free question or have it read a plan,
  with optional session continuity for follow-ups). Every call is routed through the
  parax-codex adapter; Codex output is a signal, presented verbatim (token cost,
  process trace, then conclusion), and the user decides.
  Use when asked to "codex review", "second opinion", "ask codex", "challenge this", 外部意见.
allowed-tools:
  - Bash
  - Read
  - Edit
  - AskUserQuestion
triggers:
  - codex review / second opinion
  - ask codex / challenge this
  - 外部意见 / 第二意见
metadata:
  version: "1.1.0"
---

Get an independent, blunt read from a different model on a diff, a plan, or a question.

Every Codex call goes through `bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts` — never invoke
the `codex` binary directly. The adapter owns availability probing, the timeout, JSON-stream
parsing, and auth-failure detection. On success it returns a JSON object with
`{status:"ok", mode, agent_text, trace, tokens, session_id, session_saved, stderr_tail,
malformed_lines, recommendation_valid, has_p1, auth_failed, exit_code, reason}` — `agent_text` is Codex's
answer text (every message it sent, joined); `trace` its visible process (the same notes plus each `[codex ran]` command
line — the command only, not its output, so a hostile diff cannot exfiltrate a file Codex was
lured into reading); `tokens` the four usage counters for the
turn (null when the stream ended before completing, or the adapter could not parse the usage
shape — either way treat the answer as possibly cut off);
`session_id` the conversation id a later consult can resume; `stderr_tail` the last stderr
bytes (null when clean); `malformed_lines` the count of output lines the adapter could not
parse (>0 alongside a missing answer usually means the CLI's JSON shape drifted). On any failure it sets `status`
(`auth_failed`/`timeout`/`no_content`/`failed`/`unavailable`/`version_bad`) and `reason`,
and may omit the success-only fields — so always branch on `status` before reading the rest.
Codex is a second opinion, not a decision: present its text verbatim, then the user decides.

## Step 0 — Probe

```bash
bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts probe
```

- exit 0 → available; continue.
- exit != 0 → probe prints `{available, exitCode, reason}` (no `status` field — `status` is
  only on `run` output; `available` can still be `true` on exit 3, so branch on the exit
  code, not on `available`). Read `reason` and STOP (do not build a prompt you cannot run):
  - exitCode 2 (auth not configured) → "Codex has no auth configured. Run `codex login`, or set
    `CODEX_API_KEY` / `OPENAI_API_KEY`, then re-run."
  - exitCode 1 (not installed) → "Codex CLI not found. Install it: `npm install -g @openai/codex`."
  - exitCode 3 (known-bad version) → pass the `reason` through verbatim; the user should upgrade.

The probe only confirms auth is *configured*, not that it still *works*: a ChatGPT-login token
can pass the probe and then fail mid-run with `status:"auth_failed"` (that is when you
`codex login` again — periodic re-login is inherent to the subscription/OAuth path). An API key
avoids that re-login loop entirely, but a revoked or wrong key can still fail at run time (that
run lands on `status:"auth_failed"` too — the server rejection arrives as a stdout error event,
and its `reason` says to check or replace the key). Recommend an API key to anyone who
wants zero re-login.

## Step 0.5 — Resolve the base branch

The review/challenge prompts diff this branch against its base, so resolve the real base
name first (do NOT leave `<base>` literal — an unresolved base makes `merge-base` empty and
the diff, and therefore the review gate, meaningless):

```bash
bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-base-branch.ts
```

The command tries the open PR/MR's target branch (gh/glab), the repo's default branch,
then git-native inference (`origin/HEAD` → `origin/main` → `origin/master`), and falls
back to `main` if nothing resolves. Substitute the printed `BASE_BRANCH` for `<base>`
everywhere in the prompts below. The user can always override with an explicit base
(e.g. `/codex review --base <name>`).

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

## Presenting Codex output (every mode)

On `status:"ok"`, present in this order — cost first, process second, conclusion last:

1. One cost line from `tokens`:
   `tokens: <input_tokens> in (<cached_input_tokens> cached) / <output_tokens> out (<reasoning_output_tokens> reasoning)`.
   `tokens` null → print `tokens: unknown (stream cut off, or usage format changed)` and treat
   the answer as possibly cut off.
2. `trace` under `CODEX (process):` — Codex's interim notes and each `[codex ran]` command
   line (command only, no output — a review-tool safety choice). Skip this block when it adds
   nothing over `agent_text` (no commands ran — the trace is just the same messages again).
3. `agent_text` verbatim under `CODEX (<mode>):` — never replace it with a summary.

**Drift recovery (run this BEFORE the STOP in each mode's non-ok handling).** When the Codex
CLI's output shape drifts out from under the adapter, a clean run still lands on a non-ok
`status` — usually `no_content` (exit 0 but no `agent_message` parsed). Decide by what
actually came back:

- `failed` with a non-empty `agent_text` → Codex answered, then the process died. Present the
  answer per the normal order, clearly marked `partial — codex exited <exit_code> after
  answering`, and continue the mode's remaining steps (gate / ledger / plan-report);
  `has_p1` and `recommendation_valid` are computed from `agent_text`, so they stay valid here.
- `no_content`, or `failed` with empty `agent_text` and an opaque `reason` → there is no
  answer text to salvage: `trace` only ever carries Codex's interim notes and `[codex ran]`
  command lines (never a conclusion the answer itself lacks), so do NOT reconstruct findings
  from it. Report what ran (the trace command lines), and read the drift signal:
  `malformed_lines` > 0 — or a `reason` naming unparseable lines — means the CLI's JSON
  output format likely changed; say so, and point at the recapture-and-diff procedure in
  this plugin's `test/fixtures/README.md` to re-baseline. Then STOP. Do NOT invent findings
  from nothing.

`auth_failed` / `timeout` / `unavailable` / `version_bad` — and a `failed` whose `reason` names
a crash or signal death (killed before the time budget) — are genuine failures, not drift:
report `reason` and STOP without attempting recovery.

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
<prompt> | PARAX_CODEX_EXPLICIT=1 bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts run review
```

- `status` != `"ok"` → run **Drift recovery** first (it decides whether this is recoverable
  drift or a genuine stop); if it recovers, continue as ok, else report `reason` and STOP —
  do not invent findings.
- Gate: from parsed `has_p1` (`true` → **GATE: FAIL**, `false` → **GATE: PASS**). This holds
  on a Drift-recovery partial-answer run too — `has_p1` is computed from `agent_text`.

Present per **Presenting Codex output** (tokens → trace → text), the gate line appended:

```
tokens: <…>
CODEX (process):
<trace>
CODEX (review):
<agent_text — full, verbatim>
GATE: PASS | FAIL
```

GATE: FAIL → AskUserQuestion: A) investigate and fix the `[P1]` findings now (recommended)
B) note them and continue. Then surface Codex's own `Recommendation:` line.

This is advisory: the `/review` pipeline owns the requirement's verdict — a standalone
`/codex review` never changes the pipeline gate. It DOES leave a trace: persist one
ledger record so the dashboard and the plan file can see that a codex review ran:

```bash
SLUG=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)" 2>/dev/null || echo "unknown")
echo '{"type":"codex-review","ts":"<ISO-8601>","status":"<clean|issues_found>","gate":"<pass|fail>","findings":N,"findings_fixed":N,"via":"standalone","commit":"'"$(git rev-parse --short HEAD)"'"}' | bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-review-log.ts write "$SLUG"
```

Substitute: status = "clean" if GATE PASS, "issues_found" if FAIL; findings = count of
`[P1]` + `[P2]` markers in `agent_text` (a NUMBER — this record type carries counts,
not the finding-object array other record types use); findings_fixed = how many were
addressed before finishing (0 if the user chose to continue).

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
<prompt> | PARAX_CODEX_EXPLICIT=1 bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts run challenge
```

`status` != `"ok"` → run **Drift recovery** first (it decides drift-vs-stop); only if nothing
recovers, report and STOP. Otherwise present per **Presenting Codex output**
under `CODEX (challenge):`, then surface its `Recommendation:` line. No pass/fail gate —
challenge is advisory. Persist a ledger record exactly as in Step 2, with `"gate":"advisory"`,
`findings` = count of findings Codex raised (0 if none), and status accordingly.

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
> the problems. Referenced source files to read: `<list, if any>`. End with exactly one line:
> `Recommendation: <action> because <one-line reason naming the specific finding it rests on>`.
> THE PLAN:
> `<full plan content, embedded verbatim>`

```bash
<prompt> | PARAX_CODEX_EXPLICIT=1 bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts run consult
```

`status` != `"ok"` → run **Drift recovery** first (it decides drift-vs-stop); only if nothing
recovers, report and STOP. Otherwise present per **Presenting Codex output**
under `CODEX (consult):`, note any point where your own read differs ("I disagree on X
because Y"), then surface its `Recommendation:` line. Persist a ledger record exactly as
in Step 2, with `"gate":"advisory"`, `findings` = count of findings Codex raised (0 for a
plain question answered with no findings), and status accordingly.

### Session continuity (consult only)

By default every consult is a fresh Codex session and nothing is saved — pipeline callers
rely on that. To give the user follow-ups, wrap the consult like this:

1. Check for a saved conversation:

```bash
# dir form (not the plain slug): the adapter writes this file through the same sanitizer,
# so the read path must come from it too, or the two sides diverge on edge-case slugs
SLUG=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts dir "$(git remote get-url origin 2>/dev/null || pwd)" 2>/dev/null || echo "unknown")
cat ~/.parax/projects/$SLUG/codex-session.json 2>/dev/null || echo "NO_SESSION"
```

2. `NO_SESSION` → start fresh, no question. A record exists → AskUserQuestion:
   A) Start a new conversation (recommended — independent questions stay independent)
   B) Continue the saved one (Codex remembers that conversation's context) — show the
   record's `branch` and `saved_at`, and warn when its `branch` differs from the current one.
3. **New conversation** → run the consult exactly as above but with `CODEX_SAVE_SESSION=1`
   prefixed to the adapter call — that flag makes the adapter save the session pointer for
   follow-ups (pipeline callers never set it, so they can never clobber this file).
4. **Continue** → pipe ONLY the follow-up question (the context already lives in the session —
   do not re-embed the plan) to the resume subcommand, same env flag:

```bash
printf '%s' "<follow-up prompt>" | CODEX_SAVE_SESSION=1 PARAX_CODEX_EXPLICIT=1 bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts resume <session_id>
```

5. Resume `status` != `"ok"` → resume uses the same adapter path as `run`, so first apply
   **Drift recovery** (a `failed` resume with non-empty `agent_text` presents as a partial
   answer; `no_content` means the answer did not parse — that is drift, not a stale session).
   If recovery does not apply, decide by what the `reason` means — not by status name alone:
   - The saved pointer is bad or gone — `reason` says the session id is invalid (a corrupt
     record) or the session no longer exists / aged out → the id is stale: delete the record
     (`rm -f ~/.parax/projects/$SLUG/codex-session.json`) and re-run as a NEW conversation
     (re-embed the full context this time).
   - Otherwise the failure is global or transient and the id is still good (`auth_failed`
     needs re-`codex login`; `timeout`/`version_bad`; `unavailable` because the Codex CLI is
     now missing) → report `reason` and STOP, keep the record — deleting it would throw away
     recoverable continuity.

Decode rule for the save: `status:"ok"` + `session_id` non-null + `session_saved:false`
means the adapter could not write the session file — follow-ups will not work; mention it
and continue. A fresh conversation still needs EVERYTHING in its one prompt (full plan
content etc.); a resumed one only needs the delta.

## Cross-model comparison (only when both voices exist)

When THIS session also produced a Claude-side review of the same target — a /review run, a
review subagent's findings, or findings you wrote yourself before calling Codex — append a
comparison after the Codex output:

```
CROSS-MODEL:
BOTH FOUND:  <findings raised by both — the strongest signals, act on these first>
ONLY CODEX:  <raised only by Codex>
ONLY CLAUDE: <raised only by the Claude-side review>
Agreement: <X> of <Y> distinct findings
```

Match findings by symptom and location (same defect at the same place), not by wording.
No Claude-side review happened this session → skip this section silently; never run one
just to fill the table.

## Plan file report (every mode, after the mode completes)

Update the plan file so review status is visible to anyone reading the plan.

1. Detect the plan for this branch:

```bash
setopt +o nomatch 2>/dev/null || true  # zsh compat
SLUG=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts "$(git remote get-url origin 2>/dev/null || pwd)" 2>/dev/null || echo "unknown")
branch=$(git branch --show-current)
if [ -z "$branch" ]; then echo "NO_PLAN"; else
  branch_safe=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts branch "$branch")
  PLANS=$(ls -t ~/.parax/projects/$SLUG/*-${branch_safe}-plan-*.md 2>/dev/null)
  echo "${PLANS:-NO_PLAN}"
fi
```

If it prints `NO_PLAN` (detached HEAD or no plan on this branch), skip this section
silently — not every codex run has a plan behind it. One line → that is the plan.
2+ lines → do NOT auto-pick the newest; AskUserQuestion which plan this codex run
belongs to (same rule as plan location everywhere else). If this codex run already
worked against a specific plan (consult mode read one), use that same file — skip
the question.

2. Read the plan file. Find the `## PARAX REVIEW REPORT` section and its
   `| Review | Status | Findings |` table:
   - Table exists → add or replace the single row
     `| Codex Review | <PASS|FAIL|advisory> | <N> |` (Edit tool; row-level change,
     do NOT touch other rows or the VERDICT/unresolved lines).
   - Section exists but its table has a DIFFERENT column shape (e.g. /review's
     persisted `Review | Runs | Last Run | Status` table) → do not touch the
     table; add or replace a single `**CODEX:** <PASS|FAIL|advisory> — <N> findings`
     line directly below it. NEVER append a second `## PARAX REVIEW REPORT` section.
   - No `## PARAX REVIEW REPORT` section yet → append one at the END of the file:

```markdown
## PARAX REVIEW REPORT

| Review | Status | Findings |
|--------|--------|----------|
| Codex Review | <PASS|FAIL|advisory> | <N> |

VERDICT: CODEX <PASS|FAIL|advisory> — standalone second opinion, does not gate the pipeline

NO UNRESOLVED DECISIONS
```

   (review mode: PASS/FAIL from the gate; challenge/consult: `advisory` with the
   findings count.) If an Edit fails (concurrent change), re-read the plan and retry once.
   A later pipeline review (plan-review/plan-arch-review/review) rewrites this section
   delete-old-write-new and may supersede the Codex Review row — that is fine; the
   ledger record is the trace of record, and /review's dashboard re-surfaces codex
   evidence from it.

3. **Exit self-check (BLOCKING).** Before declaring this skill done, when a plan file
   was found: re-read the plan file and confirm the codex evidence this run wrote is
   present in whichever form step 2 used (the `| Codex Review |` row, or the
   `**CODEX:**` line under a different-shaped table) and `## PARAX REVIEW REPORT` is still
   the LAST `## ` heading; if THIS run appended the minimal
   report (owns the whole section), also confirm its final non-whitespace line is
   `NO UNRESOLVED DECISIONS`; run
   `bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-review-log.ts read "$SLUG"` once (derive `$SLUG`
   as in the block above) and confirm the `codex-review` record written by the mode
   step is present (matching commit — every mode writes one: review with pass/fail,
   challenge/consult with advisory). Any item fails → do the missing work; do NOT
   declare done.

## Rules

- **Repo read-only.** The adapter runs Codex in a read-only sandbox, and this skill never
  modifies repository files. Its only writes are the plan file's Codex Review row, the
  ledger record, and the consult session pointer (`codex-session.json`, written by the
  adapter itself when `CODEX_SAVE_SESSION=1`) — all outside the repo, under `~/.parax/`.
- **Verbatim first, synthesis after.** Show Codex's full output, then add your own take — never
  replace its words with a summary.
- **Signal, not decision.** Cross-model agreement is a recommendation; the user decides.
- **No recommendation → say so.** When the adapter reports `recommendation_valid:false` (Codex
  ended without a clear `Recommendation:` line), tell the user Codex gave no clear
  recommendation — do NOT invent one on its behalf.
- **Reasoning effort** defaults to `medium`. When the user asks for more depth ("think
  harder", 想深一点) or a diff clearly needs it, re-run the same prompt with the effort as
  the extra `run` argument — e.g. `run challenge xhigh` (valid:
  none/minimal/low/medium/high/xhigh). Deeper costs real time and tokens — say so when you
  switch. `resume` takes no effort argument (the session keeps its own).
- **Distraction check.** If `agent_text` shows Codex reading INSTALLED harness files outside
  the repo (paths under `~/.claude/`, `~/.agents/`, or `agents/openai.yaml`) instead of the
  requested code, it wandered off — warn the user and offer to retry. (The repo's own `skills/`
  source is a legitimate review target, not a distraction — do not flag it.)
- **Web lookups are expected** (adapter-level, so the same in every mode): the adapter pins
  Codex's web search on (`tools.web_search=true`), so mid-review doc/API lookups are
  legitimate work — when they appear in the process trace, do NOT flag them under the
  distraction check above. (Process trace and token readout are surfaced — see Presenting
  Codex output.)

## Next Steps

Standalone second opinion — nothing downstream depends on it. For the full code-review phase
that owns the verdict and ledger, use /review.
