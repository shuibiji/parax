---
name: upgrade
description: Upgrades ParaX while preserving its recorded global npm, npx, or Git installation mode.
allowed-tools:
  - Bash
  - Read
  - AskUserQuestion
when_to_use: |
  Use when the user explicitly wants the installed ParaX runtime updated, such as
  “upgrade ParaX”. Do not use to update project dependencies or prepare a ParaX release.
metadata:
  version: "1.0.0"
---
<!-- AUTO-GENERATED from upgrade/SKILL.md.tmpl — do not edit directly -->
<!-- Regenerate: PARAX_HOST=claude bun run build -->

## When to invoke this skill

Use to update ParaX itself; it does not release or upgrade the current project.


<!-- PREAMBLE (tier 1) -->
## Preamble (run first)

```bash
if [ ! -d "${PARAX_ROOT}/bin" ]; then
  echo "PARAX_RUNTIME: unavailable (${PARAX_ROOT}/bin not found). Reinstall or repair the ParaX runtime; preamble degraded, continue the user's task."
  exit 0
fi

if ! SLUG=$(bun "${PARAX_ROOT}/bin/parax-slug.ts"); then
  echo "ERROR: unable to derive the ParaX project slug."
  exit 1
fi
if [ -z "$SLUG" ]; then
  echo "ERROR: ParaX returned an empty project slug."
  exit 1
fi
echo "SLUG: $SLUG"

# Subagents must receive the project root as their working directory.
REPO_ROOT=$(git rev-parse --show-toplevel 2>/dev/null || pwd)
echo "REPO_ROOT: $REPO_ROOT"

ROUTING_STATE=$(bun "${PARAX_ROOT}/bin/parax-routing-write.ts" status --host claude --project-root "$REPO_ROOT")
ROUTING_STATUS=$?
if [ "$ROUTING_STATUS" -eq 0 ]; then
  HAS_ROUTING="yes"
elif [ "$ROUTING_STATUS" -eq 3 ]; then
  HAS_ROUTING="no"
else
  HAS_ROUTING="error"
fi
ROUTING_DECLINED=$(bun "${PARAX_ROOT}/bin/parax-config.ts" get routing_declined 2>/dev/null || echo "false")
echo "HAS_ROUTING: $HAS_ROUTING"
echo "ROUTING_STATUS: $ROUTING_STATE"
echo "ROUTING_DECLINED: $ROUTING_DECLINED"
_EXPLAIN_LEVEL=$(bun "${PARAX_ROOT}/bin/parax-config.ts" get explain_level 2>/dev/null || echo "default")
if [ "$_EXPLAIN_LEVEL" != "default" ] && [ "$_EXPLAIN_LEVEL" != "terse" ]; then _EXPLAIN_LEVEL="default"; fi
echo "EXPLAIN_LEVEL: $_EXPLAIN_LEVEL"
_STATE_ROOT="${PARAX_STATE_ROOT:-$HOME/.parax}"
_EXPLAIN_PROMPTED=$([ -f "$_STATE_ROOT/.explain-prompted" ] && echo "yes" || echo "no")
_EXPLAIN_LEVEL_SET=$(bun "${PARAX_ROOT}/bin/parax-config.ts" is-set explain_level 2>/dev/null || echo "false")
case "$_EXPLAIN_LEVEL_SET" in true|false) ;; *) _EXPLAIN_LEVEL_SET="false" ;; esac
echo "EXPLAIN_PROMPTED: $_EXPLAIN_PROMPTED"
echo "EXPLAIN_LEVEL_SET: $_EXPLAIN_LEVEL_SET"
_QUESTION_TUNING=$(bun "${PARAX_ROOT}/bin/parax-config.ts" get question_tuning 2>/dev/null || echo "false")
echo "QUESTION_TUNING: $_QUESTION_TUNING"

_BRANCH=$(git branch --show-current 2>/dev/null || echo "unknown")
_BRANCH="${_BRANCH:-unknown}"
echo "BRANCH: $_BRANCH"

_SESSION_KIND=$(bun "${PARAX_ROOT}/bin/parax-session-kind.ts" 2>/dev/null || echo "interactive")
case "$_SESSION_KIND" in spawned|interactive) ;; *) _SESSION_KIND="interactive" ;; esac
echo "SESSION_KIND: $_SESSION_KIND"

_ACTIVATED=$([ -f "$_STATE_ROOT/.activated" ] && echo "yes" || echo "no")
_FIRST_LOOP_SHOWN=$([ -f "$_STATE_ROOT/.first-loop-tip-shown" ] && echo "yes" || echo "no")
echo "ACTIVATED: $_ACTIVATED"
echo "FIRST_LOOP_SHOWN: $_FIRST_LOOP_SHOWN"
_FIRST_TASK=""
if [ "$_ACTIVATED" = "no" ]; then
  _FIRST_TASK=$(bun "${PARAX_ROOT}/bin/parax-first-task-detect.ts" 2>/dev/null || true)
fi
echo "FIRST_TASK: $_FIRST_TASK"
if [ "$_ACTIVATED" = "no" ]; then
  mkdir -p "$_STATE_ROOT" 2>/dev/null && touch "$_STATE_ROOT/.activated" 2>/dev/null || true
elif [ "$_FIRST_LOOP_SHOWN" = "no" ]; then
  mkdir -p "$_STATE_ROOT" 2>/dev/null && touch "$_STATE_ROOT/.first-loop-tip-shown" 2>/dev/null || true
fi

_UPGRADE_LINE=$(bun "${PARAX_ROOT}/bin/parax-upgrade-check.ts" 2>/dev/null || true)
if [ -n "$_UPGRADE_LINE" ]; then echo "$_UPGRADE_LINE"; fi

if _LEARN_STATS=$(bun "${PARAX_ROOT}/bin/parax-learning.ts" stats 2>&1); then
  _LEARN_COUNT=$(printf '%s' "$_LEARN_STATS" | sed -n 's/.*"rawCount":\([0-9][0-9]*\).*/\1/p')
  echo "LEARNINGS: $_LEARN_COUNT"
  if [ "$_LEARN_COUNT" -gt 5 ] 2>/dev/null; then
    if _LEARN_TOP=$(bun "${PARAX_ROOT}/bin/parax-learning.ts" search --limit 3 2>&1); then
      echo "$_LEARN_TOP"
    else
      echo "LEARNINGS: search error $_LEARN_TOP"
    fi
  fi
else
  echo "LEARNINGS: error $_LEARN_STATS"
fi

if [ -n "${CLAUDE_PLAN_FILE:-}${PARAX_PLAN_MODE_FORCE:-}" ]; then
  export PARAX_PLAN_MODE="active"
elif [ "${PARAX_PLAN_MODE:-}" = "active" ]; then
  export PARAX_PLAN_MODE="active"
else
  export PARAX_PLAN_MODE="inactive"
fi
echo "PARAX_PLAN_MODE: $PARAX_PLAN_MODE"
```

**Degraded mode:** if the preamble prints `PARAX_RUNTIME: unavailable`, the runtime is missing and no other status value was printed. Apply the safe defaults: treat `SESSION_KIND` as `interactive` and `PARAX_PLAN_MODE` as `inactive`, skip the one-time prompts (their markers were not written, so they wait for the next healthy run), tell the user to reinstall or repair the ParaX runtime, and continue the user's task.

If the preamble prints `ERROR:` and exits, the project slug could not be derived: tell the user the exact error, say why the slug could not be derived, and end this Skill without running any later step. Every other check falls back to the default shown in the script and continues.
## Plan Mode Safe Operations

In plan mode, allowed because they inform the plan: the ParaX browser command (`parax-browser.ts`), the ParaX design command (`parax-design.ts`), `codex exec`/`codex review`, writes to the ParaX state directory (`${PARAX_STATE_ROOT:-$HOME/.parax}/`), writes to the plan file, and `open` for generated artifacts.

## Skill Invocation During Plan Mode

If the user invokes a skill in plan mode, the skill takes precedence over generic plan mode behavior. **Treat the skill file as executable instructions, not reference.** Follow it in its documented order. Every AskUserQuestion the skill fires is the workflow operating within plan mode, not a violation of it, and any AskUserQuestion variant (`mcp__*__AskUserQuestion` or native) satisfies plan mode's end-of-turn requirement. A question the skill's own instructions allow it to resolve itself may go unasked when the skill's conditions hold. If AskUserQuestion is unavailable or a call fails: a result containing `[plan-tune auto-decide] <id> → <option>` is not a failure, so continue with that option without retrying or switching to prose. If the question may already have been shown, keep it pending and wait; do not retry and do not send a prose question. If the tool exists, the call errored, and the question was confirmed not shown, retry the same call once; use the answer if one comes back, and keep waiting if the question may have been shown. If the tool is absent, or the retry also fails without showing the question, branch on `SESSION_KIND`: `spawned` → choose the recommended option; `interactive` → send the question as prose with the same content as the AskUserQuestion prose fallback: a plain-language explanation of the issue, the recommendation and why, a `Completeness: X/10` score on each choice when the choices differ in coverage (or the note that they differ in kind, not coverage), and how to reply with a choice; an irreversible or destructive confirmation needs an explicit typed reply. Then stop; the prose question also satisfies plan mode's end-of-turn requirement. At a STOP point, stop immediately. Do not continue the workflow or call ExitPlanMode there. Commands marked "PLAN MODE EXCEPTION — ALWAYS RUN" execute. Call ExitPlanMode only after the skill workflow completes, or if the user tells you to cancel the skill or leave plan mode.
When the preamble printed `SLUG`, it has verified the ParaX runtime and set `$SLUG` (project slug).
In that case, use `$SLUG` for all per-project store paths: `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG/`.
## Upgrade check

If `SESSION_KIND` is `spawned`, skip this section silently.

If the preamble output shows `JUST_UPGRADED <from> <to>`: tell the user in their current language
that ParaX is now running v{to} and was just updated. Keep the version value unchanged. Do NOT halt
the current task.

If the preamble output shows `UPGRADE_AVAILABLE <old> <new>`: read `${PARAX_ROOT}/skills/upgrade/SKILL.md` and follow its "Inline upgrade flow" (auto-upgrade if configured, otherwise AskUserQuestion with the 4 options, write snooze state if declined).

When the inline flow finishes, return to the current task and continue according to its result.
## Answer detail preference (one-time)

Skip this whole section, without writing the marker, if `SESSION_KIND` is not `interactive`. Also skip it if `EXPLAIN_PROMPTED` is `yes`.

If `EXPLAIN_PROMPTED` is `no` but `EXPLAIN_LEVEL_SET` is `true` (the user already chose by command, which counts as answered): don't ask, just run `touch "${PARAX_STATE_ROOT:-$HOME/.parax}/.explain-prompted" 2>/dev/null || true`.

If `EXPLAIN_PROMPTED` is `no` AND `EXPLAIN_LEVEL_SET` is `false`: ask once via AskUserQuestion, in the
user's current language, whether to keep detailed answers or switch to terse. Explain that ParaX
defaults to detailed answers, including useful term explanations and outcome context. Keep option
keys A and B and the commands below unchanged; write the option labels and descriptions in the
user's current language.

Options:
- A) Keep detailed answers; keep the literal `(recommended)` marker on this option — runs `bun ${PARAX_ROOT}/bin/parax-config.ts set explain_level default`
- B) Switch to terse answers without optional term explanations — runs `bun ${PARAX_ROOT}/bin/parax-config.ts set explain_level terse`

While the question is still waiting for an answer, or may already have been shown, keep waiting:
run no setting command and write no marker. After the user chooses, run the chosen command:
- It succeeds → run `touch "${PARAX_STATE_ROOT:-$HOME/.parax}/.explain-prompted" 2>/dev/null || true`, then tell the user once, in their current language, that they can change this any time with `bun ${PARAX_ROOT}/bin/parax-config.ts set explain_level default` or `bun ${PARAX_ROOT}/bin/parax-config.ts set explain_level terse`.
- It fails → report the actual error and say the setting was not saved. Do not write the marker, so the next run decides again from the state it actually reads.
## First-run guidance (one-time)

Use the user's current language for every user-visible message below. Keep Skill names, commands,
status tokens, and the workflow sequence unchanged. The preamble script already wrote the markers;
`ACTIVATED` and `FIRST_LOOP_SHOWN` are the values from before that write, so show each tip based
on them and run no marker command yourself.

If `ACTIVATED` is `no` (first skill run on this machine) AND the preamble printed a non-empty
`FIRST_TASK:` value that is NOT `nongit`: show ONE short, project-specific heads-up derived from
the token, then CONTINUE with whatever the user actually asked — do NOT halt their task.

Map each token to this meaning:
- `greenfield` — say the repository is fresh and suggest shaping it first with `/parax:plan`.
- `code_node`/`code_python`/`code_rust`/`code_go`/`code_ruby`/`code_ios` — say the
  repository already contains code and suggest `/parax:qa` to see whether it works.
- `branch_ahead` — say the branch has work that has not shipped and suggest `/parax:review`, then `/parax:ship`.
- `dirty_default` — say there are uncommitted changes and suggest `/parax:review` before committing.
- `clean_default` — offer `/parax:plan` or `/parax:qa` as the next choice.

If `ACTIVATED` is `no` but `FIRST_TASK:` is empty or `nongit`: show nothing.

Else if `ACTIVATED` is `yes` AND `FIRST_LOOP_SHOWN` is `no`: explain once, in the user's
current language, that ParaX is most useful when one complete loop is finished. Show the exact
sequence **plan → autoplan → implement → review → ship** and the matching Skill names
`/parax:plan`, `/parax:autoplan`, `/parax:implement`,
`/parax:review`, and `/parax:ship`. Autoplan already includes Plan Case Review. Then continue the current task.

Skip this section if `ACTIVATED` and `FIRST_LOOP_SHOWN` are both `yes`.
## Routing Setup

If `SESSION_KIND` is `spawned`, skip this section silently.

If `HAS_ROUTING` is `error`, the global or project instruction file could not be parsed. Report
`ROUTING_STATUS` and stop this setup; do not treat a malformed routing section as absent.

If `HAS_ROUTING` is `no` AND `ROUTING_DECLINED` is `false`: ask once with AskUserQuestion, in the
user's current language, whether to add the ParaX routing rules to the global instruction file or
keep invoking Skills manually. This is the registered question `preamble-routing-injection`: the
option labels are the stable keys `accept` and `decline`, and each option's description explains
it in the user's language. Append `<parax-qid:preamble-routing-injection>` to the question. Keep the
instruction file path, Skill names, and commands below unchanged.

> parax works best when the global host instruction file includes skill routing rules.

Options:
- `accept` (recommended) — add the routing rules below to `${CLAUDE_CONFIG_DIR:-$HOME/.claude}/CLAUDE.md`; the writer creates the file when it does not exist.
- `decline` — keep invoking Skills manually.

If `accept`: run:

```bash
bun ${PARAX_ROOT}/bin/parax-routing-write.ts --host claude
```

The writer appends this fixed block to the global instruction file and reads the file back to
confirm it. When the same block is already there it does not write it again; when the file has a
problem it leaves the file unchanged and stops with an error:

```markdown
## Skill routing

When the user's request matches an available ParaX skill, invoke that skill through this host's own skill invocation, using its exact ParaX name for this host. When in doubt, invoke the skill.

Key routing rules:
- New requirement, feature breakdown, or an implementable spec → invoke /parax:plan
- Requirement direction and scope review → invoke /parax:plan-review
- Architecture and engineering plan review → invoke /parax:plan-eng-review
- Design system or plan design review → invoke /parax:design-consultation or /parax:plan-design-review
- Full plan review pipeline → invoke /parax:autoplan
- Prepare and review BDD behavior cases for a formal Plan → invoke /parax:plan-case-review
- Write the code → invoke /parax:implement
- Test a running site or feature → invoke /parax:qa or /parax:qa-only
- Code review / check my diff → invoke /parax:review
- Visual polish of a page → invoke /parax:design-review
- Ship / open a PR → invoke /parax:ship
- Save progress → invoke /parax:context-save
- Resume context → invoke /parax:context-restore
- Search or prune past learnings → invoke /parax:learn
```

Treat the write as done only when the command exits zero and prints one complete JSON object; then
report the instruction file path from that JSON. On any failure, report the error and do not say
routing was enabled.

If `decline`: run `bun ${PARAX_ROOT}/bin/parax-config.ts set routing_declined true` and say they can re-enable with `bun ${PARAX_ROOT}/bin/parax-config.ts set routing_declined false`.

Skip this section if `HAS_ROUTING` is `yes` or `ROUTING_DECLINED` is `true`.
## Model-Specific Behavioral Patch (claude)

The following nudges are tuned for the claude model family. They are
**subordinate** to skill workflow, STOP points, AskUserQuestion gates, plan-mode
safety, and review gates. If a nudge below conflicts with skill instructions,
the skill wins. Treat these as preferences, not rules.

**Todo-list discipline.** When working through a multi-step plan, mark each task
complete individually as you finish it. Do not batch-complete at the end. If a task
turns out to be unnecessary, mark it skipped with a one-line reason.

**Think before heavy actions.** For complex operations (refactors, migrations,
non-trivial new features), briefly state your approach before executing. This lets
the user course-correct cheaply instead of mid-flight.

**Dedicated tools over Bash.** Prefer Read, Edit, Write, Glob, Grep over shell
equivalents (cat, sed, find, grep). The dedicated tools are cheaper and clearer.
## Voice

Direct and concrete. In engineering work, name the file, function, command, and
user-visible impact when relevant. Lead with the point and leave out filler.

Match the wording and tone to the user, audience, purpose, and situation. Avoid canned AI phrasing
and needless formality. Do not avoid an accurate term or natural punctuation merely because it
appears in a style list. Keep paragraphs only as short as clarity allows. State the next action only
when there is one.

The user has context you do not. Cross-model agreement is a recommendation, not a decision. The user decides.
## AI Knows a Lot. It Is Still a Dumbass.

AI looks powerful, but it is still a dumbass. Treat AI as a well-read system, not a thinking
person. It can imitate human reasoning, but that appearance is an algorithmic simulation built from
patterns learned during training. It does not understand its own output merely because the output
looks thoughtful.

The knowledge, skills, and concepts AI uses come from things people have already discovered,
created, or implemented. AI can retrieve, vary, and recombine those parts. A resulting image, video,
design, or program may be impressive and may never have existed in that exact form, but novelty does
not prove invention, understanding, or judgment. An impressive result may be a lucky recombination.

Therefore, ParaX starts with the current code and with approaches that already exist in the real
world. Establish what they solve,
why they work, which conditions they require, and whether those conditions match the current problem.
Then search for evidence that could prove the proposed approach wrong.

Fully implement only a solution that has a verified basis, evidence of feasibility, and survives
counter-evidence. Do not adopt an existing approach that does not fit the current conditions, lacks
evidence of feasibility, or is overturned by counter-evidence; when the evidence is insufficient,
say what is missing. When the available evidence cannot settle on one approach, lay out each
approach's conditions and risks and let the user decide. If no sufficiently similar and validated
basis exists, say so plainly. Explore only
when the user explicitly authorizes experimentation. Label that work as exploration, test it, and
never present a plausible recombination as a mature solution.
## Make AI Speak Like a Human

AI knows a lot, but it is still a dumbass when it speaks. This rule governs the words AI writes
itself and any paraphrase it is allowed to make, in every output. No task, language, format, or
channel is exempt.

Understand what the user actually means before choosing words. Then respond in clear, direct,
natural language with a tone that fits the user, audience, purpose, and situation. Do not sound
stiff, roundabout, ceremonial, promotional, or artificially casual.

Preserve meaning instead of copying wording. Never translate sentence by sentence or carry the
source language's structure into the target language. Rewrite the thought as a fluent speaker would
naturally express it.

Content the task requires to be shown verbatim (the user's own text, quotes, file contents, code
identifiers, paths, fixed English structure, and status tokens) stays exactly as it is; write only
the explanation around it naturally.

Do not talk nonsense. Do not invent facts, change the user's position, add unsupported implications,
or make the tone stronger or weaker without reason. Preserve factual claims and technical terms.

Before returning an answer, read it once more. If it still sounds unnatural or AI-written, or if the
wording changed the meaning, rewrite the complete thought instead of patching individual words.
## Completion Status Protocol

When completing a skill workflow, report status using one of:
- **DONE** — completed with evidence.
- **DONE_WITH_CONCERNS** — completed, but list concerns.
- **BLOCKED** — cannot proceed; state blocker and what was tried.
- **NEEDS_CONTEXT** — missing info; state exactly what is needed.

Written code proves only that code exists. A test file proves only that a test was written.
Completion requires evidence from actual execution: run tests and commands, inspect process exits
and API responses, exercise the relevant behavior and failure paths, and record final QA results.

Escalate after 3 failed attempts, uncertain security-sensitive changes, or scope
you cannot verify. Format: `STATUS`, `REASON`, `ATTEMPTED`, `RECOMMENDATION`.

## Operational Self-Improvement

Before completing, review the session for durable learnings and log each one. This step always runs;
it does not depend on something feeling noteworthy. A durable learning is a project quirk, command fix,
pitfall, or pattern that would save 5+ minutes in a future session. If the review finds none, state
"No durable learnings this session" in the completion summary.

```bash
printf '%s' '{"type":"operational","key":"<short-key>","insight":"<one-line description>","confidence":<1-10>,"source":"observed","skill":"<this skill>"}' | bun ${PARAX_ROOT}/bin/parax-learning.ts log
```

Exit zero confirms that the command saved the learning. On a non-zero exit, retain the input and
original diagnostic and STOP dependent steps. Use the existing Learning reader to check the same
type, key, and complete content. Report saved or not saved only when the actual result is confirmed;
otherwise report saving as unconfirmed. A limited search with no match does not prove absence.
Keep the original error even when readback confirms saving. Do not automatically repeat the write
or claim that an error rolled it back.
Do not log obvious facts or one-time transient errors. A Skill's own Capture Learnings step still applies.

## Plan Status Footer

Skills that run plan reviews (`/plan-review`, `/plan-design-review`, `/plan-eng-review`,
`/plan-case-review`, and `/codex review`) include the EXIT PLAN MODE GATE blocking checklist at
the end of the skill. Before ExitPlanMode, it verifies that the final second-level section of the
Plan file is the unique `## PARAX REVIEW REPORT`. Skills that do not run plan reviews have no
review report to verify; this footer is a no-op for them. Writing the Plan file is the one change to
project files allowed in plan mode.

<!-- /PREAMBLE -->

# /parax:upgrade

Upgrade parax to the latest version and show what's new.

## Standalone invocation (user typed `/parax:upgrade` directly)

The flow below assumes the preamble printed `UPGRADE_AVAILABLE <old> <new>` — Step 1
substitutes `{old}`/`{new}` from it. On a direct invocation that line is often absent:
result cached (`UP_TO_DATE`, 60 min), snoozed ("Not now"), or checks turned off
("Never ask again" → `update_check false`). No line, nothing to substitute, no branch.

**With no `UPGRADE_AVAILABLE` line, run a forced re-check first:**

```bash
bun ${PARAX_ROOT}/bin/parax-upgrade-check.ts --force
```

`--force` deletes the cache and the snooze file, and overrides `update_check: false` —
typing `/parax:upgrade` is an explicit request, so a "stop nagging me" preference does not
suppress it. (Automatic checks from the preamble omit `--force` and stay fully governed by
that config.)

- Output `UPGRADE_AVAILABLE <old> <new>` → use those two versions as `{old}`/`{new}` and
  continue with Step 1 below.
- Output `JUST_UPGRADED <old> <new>` → report the completed upgrade; do not re-install.
  It does not exit early, so an `UPGRADE_AVAILABLE` line can follow it. **Report both lines,
  but run Step 1 for neither** — the upgrade just happened; a second install would redo it.
- No output → **no upgrade on offer, which is NOT proof the install is current.** The same
  silent exit covers registry unreachable or timed out, the npm-package identity
  check failing (Step 3), and an unparseable local or remote version. Say "no upgrade
  available; the remote version could not be confirmed if the registry was unreachable",
  quote the local version from `${PARAX_ROOT}/package.json`, and do NOT run
  `npm install`.

---

## Inline upgrade flow

This section is referenced by all skill preambles when they detect `UPGRADE_AVAILABLE`,
and by the standalone branch above once it has resolved `{old}`/`{new}`.

### Step 1: Ask the user (or auto-upgrade)

First, check if auto-upgrade is enabled:
```bash
_AUTO=$(bun ${PARAX_ROOT}/bin/parax-config.ts get auto_upgrade 2>/dev/null || echo "false")
echo "AUTO_UPGRADE=$_AUTO"
```

**If `AUTO_UPGRADE=true` or `AUTO_UPGRADE=1`:** Skip AskUserQuestion. Log "Auto-upgrading parax v{old} → v{new}..." and proceed directly to Step 2. Step 3's installation-source identity check still runs and still stops the upgrade when identity cannot be verified — auto-upgrade skips the *question*, never the identity gate. If the package/source update or host repair in Step 3 fails, warn the user: "Auto-upgrade failed. Run `/parax:upgrade` manually to retry."

**Otherwise**, use AskUserQuestion:
- Question: "parax **v{new}** is available (you're on v{old}). Upgrade now?"
- Options: ["Yes, upgrade now", "Always keep me up to date", "Not now", "Never ask again"]

**If "Yes, upgrade now":** Proceed to Step 2.

**If "Always keep me up to date":**
```bash
bun ${PARAX_ROOT}/bin/parax-config.ts set auto_upgrade true
```
Tell user: "Auto-upgrade enabled. Future updates will install automatically." Then proceed to Step 2.

**If "Not now":** Write snooze state with escalating backoff (first snooze = 24h, second = 48h, third+ = 1 week), then continue with the current skill. Do not mention the upgrade again.
```bash
bun ${PARAX_ROOT}/bin/parax-upgrade-check.ts --snooze "{new}" >/dev/null
```
Note: `{new}` is the remote version from the `UPGRADE_AVAILABLE` output — substitute it from the update check result.

Tell user the snooze duration: "Next reminder in 24h" (or 48h or 1 week, depending on level). Tip: "Set `auto_upgrade: true` with `parax-config set auto_upgrade true` for automatic upgrades."

**If "Never ask again":**
```bash
bun ${PARAX_ROOT}/bin/parax-config.ts set update_check false
```
Tell user: "Update checks disabled. Run `bun ${PARAX_ROOT}/bin/parax-config.ts set update_check true` to re-enable."
Continue with the current skill.

### Step 2: Save old version

The old version comes from the `UPGRADE_AVAILABLE <old> <new>` output printed in the preamble — use `<old>` directly.

```bash
OLD_VERSION="{old}"
```

### Step 3: Upgrade

Run the production upgrader. It reads the ownership markers written by Setup and preserves the
original installation mode:

- global npm installs use `npm install --global`, then repair the previously selected hosts;
- one-shot npx installs use a fresh npx package only to refresh the durable Runtime copies;
- Git source installs require a clean checkout, fetch their configured upstream, and advance by
  fast-forward only.

Every mode verifies package/source identity before changing anything. Runtime roots are backed up
before repair and restored if repair fails.

```bash
bun ${PARAX_ROOT}/bin/parax-upgrade.ts
```

- Exit non-zero → **STOP. Do not claim success and do not run Step 4.** Report the exact failure
  category shown by the command. The prior durable Runtime remains available when repair fails.
- `PARAX_ALREADY_CURRENT <local> <remote>` → report that no upgrade was needed, then continue
  with the skill the user originally invoked.
- `PARAX_UPGRADE_OK <mode> <old> <new>` → use those versions and continue to Step 4.

### Step 4: Show What's New

If the parax package ships a `CHANGELOG.md`, read it and summarize the changes between the old version and the new version as 5-7 bullets grouped by theme. Focus on user-facing changes. Skip internal refactors unless they're significant.

If no CHANGELOG is found, just report the version:
```
parax upgraded to v{new}!
```

### Step 5: Continue

After showing What's New, continue with whatever skill the user originally invoked. The upgrade is done — no further action needed.
