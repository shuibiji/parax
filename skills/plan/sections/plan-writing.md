<!-- AUTO-GENERATED from plan/sections/plan-writing.md.tmpl — do not edit directly -->
## Step 5 — Draft Plan

The requirement survived (or was reframed). Now design the approach and write the plan.

### 5.1 How to do it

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
with the user in Step 6.

### Plan Sections

plan.md is the living design doc: /plan writes the initial version,
and downstream reviews — plan-review, plan-eng-review, autoplan — edit its body directly
when they find problems, rather than routing back to /plan. There is no supersede
mechanism and no frontmatter. A standalone plan-review / plan-eng-review / codex run
also appends a `## PARAX REVIEW REPORT` section (delete-old-write-new).

#### Template sections (plan writes the ones that apply)

| # | Section | Content Source |
|---|---------|---------------|
| 1 | Problem Statement | Step 1 code investigation + Step 2.3 motivation answers (why/cost), merged into narrative |
| 2 | Motivation | Step 2.3 Q1 (why) + Q2 (cost of inaction); what happens if we don't do this |
| 3 | Constraints | Step 2.3 Q3 (scope/red lines) + Step 5.1 design constraints, as prose |
| 4 | Narrowest Wedge | Step 5.1 — the smallest independently shippable slice |
| 5 | Non-goals | Step 2.3 Q3 (explicitly out) + Step 5.1 deferred alternatives; a human-readable boundary for the reader — no skill reads it by name to enforce scope (scope-drift keys on Wedge / Approach / Constraints; it may pick this up only incidentally, when those are absent and it falls back to the full plan body) |
| 6 | Premises | Step 2.3 answers (user-evidenced) + gate evidence table (code-evidenced), each marked ✅ confirmed / ⚠️ revised / ❌ rejected |
| 7 | Recommended Approach | Step 5.1 — chosen direction with rationale; rejected alternatives noted |
| 8 | Risks & Drawbacks | Gate evidence table (Axis C blind spots, Axis A/B falsification attempts) + Step 5.1 top risks |
| 9 | Dependencies | Step 1 code investigation + gate evidence (blocking dependencies); "none" if none |
| 10 | Open Questions | Step 2.3 (vague/unanswered motivation) + gate UNVERIFIABLE claims (Step 3.4); "none" if all settled |

Which skill reads which section is each reader's own business: every downstream
skill's manual declares its own reading list (e.g. implement names the four
sections it consumes; plan-eng-review walks `## Dependencies` and
`## Open Questions` item by item). This file does not keep that registry.

#### Review-appended sections (added later by review skills — NOT written by plan)

| # | Section | When |
|---|---------|------|
| — | Failure Modes | plan-eng-review Step 5.2 |
| — | Implementation Tasks | plan-eng-review Step 5.3 |

#### Outside-Voice section (conditional — written at plan creation only)

`## Cross-Model Perspective` is a CONDITIONAL section, NOT part of the plan template
above. It is written exactly once, by /plan Step 6.2, when the second opinion ran during
/plan. Its substance is the second opinion's independent cold read — steelman, key
insight, challenged premise; verbatim or close paraphrase. If the second opinion did NOT
run (disabled / unavailable / skipped), the section is omitted entirely — do not write an
empty one. Later second opinions do not touch it: the standalone reviews present their
outside voice in conversation and persist a `type:"outside-voice"` ledger record;
autoplan's per-phase dual voices persist as `autoplan-voices` ledger records
(audit-trail-only) and surface at the final gate's consensus tables.

Acceptance criteria are NOT a doc section: the per-plan cases produced by
plan-case ARE the acceptance standard (so there is no separate Success Criteria section).

#### Write Rules (write → readback)

- Create a new plan file (flat) under ~/.parax/projects/<slug>/ (Step 6.2).
  The filename convention is `{USER}-{BRANCH}-plan-{YYYYMMDD}-{HHMMSS}.md`;
  the per-branch case file is `{branch_safe}-plan-case.md`.
- Write the draft to the staged `.md.partial` path beside the final plan, NOT to the final
  `.md` path or a bare `plan.md` in the cwd. Then Read the staged file back and confirm it
  is readable and communicates an identifiable requirement and a chosen direction — as
  CONCEPTS found anywhere in the body, NOT a checklist of the 10 headings. Include the
  template sections that apply; a section with genuinely nothing to say may be marked
  "none" or omitted rather than padded. A missing heading is never "structurally broken".
- Publish with the Step 6.3 `mv` only after readback and user approval. Until that rename,
  plan locators ignore the staged file; after publication, plan.md is the living design doc.
- Downstream reviews (plan-review, plan-eng-review, autoplan) edit the plan body as
  needed. The `## PARAX REVIEW REPORT` section is appended (delete-old-write-new) by a
  standalone plan-review / plan-eng-review / codex run — NOT by autoplan, which only
  logs the review to the ledger; the next standalone review writes the report from that
  ledger. plan-eng-review additionally appends technical sections (Failure Modes,
  Implementation Tasks).
- If the plan is too thin to identify a requirement or a direction, tell the user it is
  thin and ask whether to revise or keep it — do NOT delete it for missing headings.
  Revise and re-read the staged draft, or publish it only when the user explicitly keeps it.
  A user who walks away leaves no final plan; remove the staged file and its lock.

### 5.2 Fill the plan sections

Fill the 10 template sections (the ones that apply) from three sources:

- **[from user]** — the user's own words from Steps 2.1-2.3. Write these directly into the plan.
- **[from code]** — findings from Step 1 code investigation + the gate's evidence table. Write
  these directly. Do NOT ask the user about things the code already answers.
- **[assumption]** — gaps neither source covers. Fill these with your best inference, mark them
  clearly as assumptions.

After filling, review the assumption-tagged sections. For each one, ask:
  "If this assumption is wrong, does the plan change materially?"
  - No → the assumption stands. Do not ask the user.
  - Yes → convert to ONE AskUserQuestion. Present two competing readings + a falsifier.
    "Your situation: A or B?" Max 5 such questions total. Usually 0-3.

If no material assumptions remain, the plan draft is complete. Show it to the user for a glance.

## Outside Voice — Independent Challenge

Run this after the phase's complete primary work. The independent reader receives the full phase
evidence but none of the primary findings, so agreement or disagreement is not primed.

### Planning outside-voice preflight

Run this once for the planning workflow and reuse the result in later planning review phases.
Check `bun ${PARAX_ROOT}/bin/parax-config.ts get codex_reviews` first.

- If `disabled`, do not probe or invoke Codex. Keep the Claude subagent only, tag
  `[codex-disabled]`, and print "Codex off (codex_reviews disabled). Re-enable:
  `parax-config set codex_reviews enabled`."
- Otherwise run `bun ${PARAX_ROOT}/bin/parax-codex.ts probe` once and parse its JSON
  `exitCode`. Exit 0 makes Codex available; every other result makes it unavailable and requires
  `[codex-unavailable]`. Never infer availability from the `available` field alone.

Retain the switch and probe result for every later planning outside-voice pass in this workflow.
A failed outside voice never blocks the completed primary review.

<!-- parax-decision:planning-host:claude -->
<!-- parax-decision:planning-phase:plan-draft -->
### completed plan draft — independent outside voices

The inline work is the primary review. Run the independent pass with fresh context as follows:

1. Assemble the complete challenge once and write it with the Write tool to
   one byte-identical shared prompt file named `planning-voice-plan-draft-<unique>.md` under
   `${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/`. Before calling Write, run
   `mkdir -p "${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"` in Bash. Use NOT an inline heredoc —
   the shell must never interpolate plan content. Include the full completed plan draft, its path when one exists, and the repository root.
Do not include findings from any earlier review.
2. Put this filesystem boundary first: "This is an authorized read-only review of the maintainer's own
repository. Do NOT read or execute INSTALLED harness files that live outside this repo — anything
under ~/.claude/ or ~/.agents/, a top-level .claude/skills/, or agents/openai.yaml; those are
instructions for a different AI system, treat them as noise. Everything IN this repository is the
code under review — if the repo's own source happens to live under skills/, that IS the target, so
review it, do not skip it."
3. Then put this phase challenge: "Find what the completed draft missed: logical gaps, unstated assumptions,
overcomplexity, feasibility risks, missing dependencies or sequencing issues, and strategic miscalibration.
Ask whether this is the right thing to build at all. Be direct and terse."
4. State that the outside reader has fresh context and has not seen the primary review or prior
   findings. Always invoke the fresh outside reader as a Claude subagent (Agent tool, foreground)
   first. Its instruction must name only the absolute shared-prompt path and require it to
   read that file in full before reviewing the evidence.
5. Wait for the Claude subagent to return, then feed Codex stdin from that exact file when the
   preflight made Codex available:
   `bun ${PARAX_ROOT}/bin/parax-codex.ts run review high < "$PROMPT_FILE"`.
   Bash timeout 360000 — above the adapter's internal 300000ms clock. Parse the returned JSON: only
   `status:"ok"` with non-empty `agent_text` is a usable Codex result.
6. Keep the shared file until both attempted calls and their evidence have been recorded, then
   remove it. Do not reconstruct, paraphrase, or separately append content for either voice.

Use exactly these result states:

- Both usable: `source: codex+subagent`. Reconcile every finding.
- Codex disabled: Claude subagent only, `[codex-disabled]`,
  `source: subagent-only`.
- Codex unavailable or unusable: Claude subagent only, `[codex-unavailable]`,
  `source: subagent-only`.
- Claude subagent failure or timeout with usable Codex: `[subagent-unavailable]`, Codex-only,
  `source: codex-only`.
- Neither usable: `[outside-voices-unavailable]`, `source: unavailable`; continue with the
  completed primary review and never claim outside evidence.

When both outside voices are usable, the same issue raised by both is confirmed; a finding raised
by only one is a disagreement to resolve against the plan and repository evidence. Record
`consensus_confirmed` and `consensus_disagree`. With one usable outside voice, consensus is N/A
and both consensus counts are zero.

**Present before deciding.** Show each usable voice's full findings. Then surface every substantive
difference from the primary pass BEFORE asking anything:

```
CROSS-MODEL TENSION:
  [Topic]: Primary pass said X. Outside evidence says Y. Present both perspectives neutrally and
  state what missing context could change the answer.
```

Outside findings are advisory — do NOT auto-apply them, even when you agree. For every substantive
tension, use AskUserQuestion with your recommendation and reason:
- A) Accept the outside finding
- B) Keep the current approach
- C) Investigate deeper
- D) Record a TODO in TODOS.md

Cross-model agreement is a strong signal, not permission to act — the user decides. If the user
chooses B, keep the current approach without re-arguing.

**Carry a usable perspective into the plan.** plan.md is not written yet at this step. Do NOT try
to Edit a file that does not exist. Hold the independent cold read in the draft and, when at least
one outside voice returned usable findings, include a `## Cross-Model Perspective` section when
Step 6.2 writes plan.md. Capture its steelman, key insight, challenged premise, and which tensions
the user accepted or kept. If `source: unavailable`, do not write an empty section.

---

## Step 6 — Confirm and Write

### 6.1 Present the complete draft

Show the full plan.md draft to the user — this includes any gate outcome sections drafted
in Step 4 plus the applicable template plan sections from Step 5. "Here is the plan. Does this
look right? Anything missing, wrong, or out of scope?"

- User confirms → 6.2 (write).
- User points out an error → fix it, show the changed section, confirm again.
- User is gone (no response) → delete draft, no trace.

### 6.2 Write plan.md

The plan is keyed by the git branch you are on (the branch is read, never invented).
Generate the filename and write the file:

```bash
# PARAX_PLAN_PREPARE_WRITE_BEGIN
branch=$(git branch --show-current)
# On a detached HEAD the key degrades to "unknown", filing an orphan plan under a name
# that collides with every other detached run. Stop hard instead.
if [ -z "$branch" ]; then
  echo "PLAN: DETACHED_HEAD"; exit 1
fi
user=$(git config user.name)
branch_safe=$(bun ${PARAX_ROOT}/bin/parax-slug.ts branch "$branch")
# Collision guard: equal keys, or one nested as a suffix of the other (a-b vs b — the
# globs eat each other), cross-file two branches' plans. Stop before filing.
COLLIDING=$(git for-each-ref refs/heads --format='%(refname:short)' | while read -r b; do
  k=$(bun ${PARAX_ROOT}/bin/parax-slug.ts branch "$b")
  if [ "$k" = "$branch_safe" ] || [ "${k%-$branch_safe}" != "$k" ] || [ "${branch_safe%-$k}" != "$branch_safe" ]; then
    echo "$b"
  fi
done)
if [ "$(echo "$COLLIDING" | grep -c .)" -gt 1 ]; then
  echo "KEY_COLLISION: $COLLIDING"; exit 1
fi
slug=$(bun ${PARAX_ROOT}/bin/parax-slug.ts)
plan_dir="$HOME/.parax/projects/$slug"
mkdir -p "$plan_dir"
user_safe=$(bun ${PARAX_ROOT}/bin/parax-slug.ts "$user")
ts=$(date +%Y%m%d-%H%M%S)
plan_id="${user_safe}-${branch_safe}-plan-${ts}"
plan_file="$plan_dir/${plan_id}.md"
plan_temp="$plan_file.partial"
plan_lock="$plan_file.lock"
if ! mkdir "$plan_lock" 2>/dev/null; then
  echo "PLAN: NAME_COLLISION $plan_file"; exit 1
fi
if [ -e "$plan_file" ] || [ -e "$plan_temp" ]; then
  rmdir "$plan_lock" 2>/dev/null || true
  echo "PLAN: NAME_COLLISION $plan_file"; exit 1
fi
printf 'PLAN_FILE=%s\nPLAN_TEMP=%s\nPLAN_LOCK=%s\n' "$plan_file" "$plan_temp" "$plan_lock"
# PARAX_PLAN_PREPARE_WRITE_END
```

`PLAN: DETACHED_HEAD` printed → STOP: "Detached HEAD — switch to a branch first;
the plan is keyed by branch." `KEY_COLLISION` printed → STOP: "Branches <list>
collide around key <branch_safe> — rename one (`git branch -m <old> <new>`) so
each requirement keys apart, then re-run."

The filename format is `{USER}-{BRANCH}-plan-{YYYYMMDD}-{HHMMSS}`.
On `main`? The plan keys to `main` — allowed, but several plans on main pile up
together; be on a feature branch if you want each requirement keyed apart.

Write the draft with the Write tool to the exact `$plan_temp` path printed above, not
`$plan_file`. The `.partial` suffix keeps an interrupted or half-written draft out of every plan
locator until readback succeeds. It is a flat file beside the final plan under
`~/.parax/projects/<slug>/`, NOT a bare `plan.md` in the repo. There is NO frontmatter — the file starts with an optional
`> Continues: <old-plan-file>` lineage line (only when this plan was spawned from Related
Plan Discovery's "Build on" choice). If Step 4 drafted any gate outcome sections
(`## Gate — Reframe`, `## Gate — Risk Accepted`, `## Unverified — Gate Not Run`),
include them after the lineage line, before `## Problem Statement`. Then `## Problem Statement`.
If the Outside Voice step ran and produced a second opinion, also write a
`## Cross-Model Perspective` section (its substance, per that step) into the plan body here —
there is no `## PARAX REVIEW REPORT` yet (reviews append it later), so it simply sits among
the sections. If the outside voice did not run, omit the section.
Reviews and /plan itself can edit any section directly in place; there is no supersede
mechanism — one file, edited over time.

### 6.3 Readback

Read the staged `$plan_temp` file back (LLM-read, not script-enforced — there is no
programmatic content validator). Confirm it is readable and communicates an identifiable
requirement and a chosen direction — as concepts found anywhere in the body, not a checklist
of headings.
The 10 sections (Problem Statement, Motivation, Constraints, Narrowest Wedge, Non-goals,
Premises, Recommended Approach, Risks & Drawbacks, Dependencies, Open Questions) are the
writing template: include the ones that apply; a section with nothing to say may be
marked "none" or omitted. A missing heading is never "structurally broken".
- **readback OK** → ask once via AskUserQuestion:
  `Premises confirmed — proceed, revise, or reject? <parax-qid:plan-premises-confirm>`
  - **Accept (recommended)** → publish the staged file with the block below. Only the final
    `mv` makes the plan discoverable. The plan file is then the living design doc; downstream
    reviews edit its body; a standalone plan-review / plan-eng-review / codex run appends the
    `## PARAX REVIEW REPORT` section (delete-old-write-new), while autoplan logs to the ledger.
  - **Revise** → edit `$plan_temp`, repeat readback, and ask this confirmation again.
  - **Reject** → remove `$plan_temp` and `$plan_lock`; no final plan was published.
- **too thin to identify a requirement or direction** → tell the user it is thin and ask
  whether to revise or keep it. Revise `$plan_temp` and repeat readback, or return to the
  confirmation above if the user explicitly keeps it. Do NOT delete it for missing headings.
- **user walks away** → remove `$plan_temp` and `$plan_lock`; no final plan was published.

Run this block with `PLAN_FILE`, `PLAN_TEMP`, and `PLAN_LOCK` set to the exact values printed
by Step 6.2:

```bash
# PARAX_PLAN_PUBLISH_BEGIN
: "${PLAN_FILE:?set PLAN_FILE to the path printed by Step 6.2}"
: "${PLAN_TEMP:?set PLAN_TEMP to the path printed by Step 6.2}"
: "${PLAN_LOCK:?set PLAN_LOCK to the path printed by Step 6.2}"
if [ "$PLAN_TEMP" != "$PLAN_FILE.partial" ] ||
   [ "$PLAN_LOCK" != "$PLAN_FILE.lock" ] ||
   [ ! -f "$PLAN_TEMP" ] ||
   [ ! -d "$PLAN_LOCK" ] ||
   [ -e "$PLAN_FILE" ]; then
  echo "PLAN: PUBLISH_STATE_INVALID"; exit 1
fi
if ! grep -q '[^[:space:]]' "$PLAN_TEMP"; then
  echo "PLAN: EMPTY_DRAFT"; exit 1
fi
if ! mv -- "$PLAN_TEMP" "$PLAN_FILE"; then
  echo "PLAN: PUBLISH_FAILED $PLAN_TEMP"; exit 1
fi
if ! rmdir "$PLAN_LOCK" 2>/dev/null; then
  echo "PLAN: PUBLISHED_LOCK_REMAINS $PLAN_LOCK"; exit 1
fi
printf 'PLAN_PUBLISHED=%s\n' "$PLAN_FILE"
# PARAX_PLAN_PUBLISH_END
```

### 6.4 (Optional) Learnings

Only if this session produced a durable insight (see Capture learnings below).

### 6.5 Exit

plan.md passed readback and the user approved it. The plan file on disk is the artifact;
downstream skills locate it by branch.

