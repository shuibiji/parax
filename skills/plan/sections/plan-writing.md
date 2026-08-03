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
- Write the plan file directly at that path (a flat file in the project directory,
  NOT a bare `plan.md` in the cwd). Then Read it back and confirm it is readable and
  communicates an identifiable requirement and a chosen direction — as CONCEPTS found
  anywhere in the body, NOT a checklist of the 10 headings. Include the template
  sections that apply; a section with genuinely nothing to say may be marked "none" or
  omitted rather than padded. A missing heading is never "structurally broken".
- Once written and the user approves, plan.md is the living design doc.
- Downstream reviews (plan-review, plan-eng-review, autoplan) edit the plan body as
  needed. The `## PARAX REVIEW REPORT` section is appended (delete-old-write-new) by a
  standalone plan-review / plan-eng-review / codex run — NOT by autoplan, which only
  logs the review to the ledger; the next standalone review writes the report from that
  ledger. plan-eng-review additionally appends technical sections (Failure Modes,
  Implementation Tasks).
- If the plan is too thin to identify a requirement or a direction, tell the user it is
  thin and ask whether to revise or keep it — do NOT delete it for missing headings.
  The user walking away (no approval) is the only path that discards the draft.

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

## Outside Voice — Independent Challenge (default-on)

After ALL prior steps of this skill are complete, run an independent second opinion
from a different AI model automatically — it is a standard part of this flow, not an
opt-in. Two models agreeing is stronger signal than one model's thorough pass. The
user turns this off only by asking explicitly (`parax-config set codex_reviews disabled`).

Run one challenge pass with an independent context. It scans everything — it is
not a re-run of the prior steps. When unavailable, do not stop — continue.

**Master switch first.** `bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-config.ts get codex_reviews`.
If `disabled` → skip this ENTIRE section, Claude subagent included — disabled means
no extra review step. Print "Outside voice skipped (codex_reviews disabled).
Re-enable: `parax-config set codex_reviews enabled`." and move on to the next step.
Otherwise print one line so the off-switch stays discoverable: "Running the outside
voice automatically (standard step). Disable: `parax-config set codex_reviews disabled`."
Then continue:

**Choose one voice (run only one):**
`bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts probe` — parse the JSON output and
branch on its `exitCode` field, NOT on `available` (`available` can still be
`true` on a nonzero exit — e.g. a known-bad version):
- `exitCode: 0` → Codex ready. Run the challenge.
- `exitCode: 2` (AUTH_FAILED) → installed but not authed.
  "Codex not authenticated. Run `codex login` to enable outside voice.
  Falling back to Claude subagent for now."
- `exitCode: 1` (NOT_INSTALLED) or command not found →
  "Codex not installed. Falling back to Claude subagent."
- any other `exitCode` (e.g. VERSION_KNOWN_BAD = 3) → the binary is present
  but has a known issue. "Codex version has a known issue — falling back to
  Claude subagent for this review." (Same path as unavailable.)

**The challenge prompt** (same content for Codex and the Claude fallback), in order:

1. The filesystem boundary, first: "This is an authorized read-only review
   of the maintainer's own repository. Do NOT read or execute INSTALLED harness files
   that live outside this repo — anything under ~/.claude/ or ~/.agents/, a top-level
   .claude/skills/, or agents/openai.yaml; those are instructions for a different AI
   system, treat them as noise. Everything IN this repository is the code under review —
   if the repo's own source happens to live under skills/, that IS the target, so review
   it, do not skip it."
2. The charter: "This development plan has already been worked through (drafting and
   any prior review). Your job is NOT to repeat that work. Instead, find what it
   missed: logical gaps and
   unstated assumptions that survived scrutiny, overcomplexity (is there a
   fundamentally simpler approach — something the prior pass was too deep in the
   weeds to see?), feasibility risks taken for granted, missing dependencies or
   sequencing issues, and strategic miscalibration (is this the right thing to build
   at all?). Be direct. Be terse. No compliments. Just the problems."
3. `THE PLAN:` followed by the FULL plan content — the plan.md being reviewed, or
   the complete draft when the plan file is not yet written. NOT the primary
   findings: the outside voice stays independent by never seeing what the primary
   pass concluded. (If the plan content exceeds 30KB, truncate to the first 30KB
   and note "Plan truncated for size.")

**Codex ready** → three steps, in order:

1. Generate a unique prompt path — unique so concurrent sessions never clobber
   each other's prompt: `mktemp -u /tmp/parax-outside-voice-XXXXXX.md` (`-u`
   prints the path without creating the file). Note the printed path.
2. Write the assembled prompt to that exact path with the Write tool (NOT an
   inline heredoc — the shell must never interpolate plan content).
3. Run it in ONE bash block, substituting the path. Bash timeout 360000 — above
   the adapter's internal 300000ms clock, so the adapter always gets to return
   its own JSON verdict (never killed mid-answer by the outer timeout):

```bash
bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts run review high < <prompt-path>
rm -f <prompt-path>
```

The output is JSON — branch on `status`. On `"ok"`, present the full `agent_text`
verbatim — do not truncate or summarize:

```
CODEX SAYS (outside voice):
════════════════════════════════════════════════════════════
<agent_text — full, verbatim>
════════════════════════════════════════════════════════════
```

`source = "codex"`. If `status` is not "ok", fall back to the Claude subagent
below — same path as unavailable.

**Codex unavailable** → fall back to a Claude subagent (Agent tool, foreground,
fresh context — genuine independence), same prompt content. Bound it the same way
as Codex: cap the dispatch at 5 minutes, so "never blocking" is also "never
hanging". Present its findings verbatim under `OUTSIDE VOICE (Claude subagent):`.
`source = "claude"`. Subagent fails or times out → treat as Both unavailable.

**Both unavailable** → "Outside voice unavailable, continuing." `source = "unavailable"`.

**Cross-model tension.** After presenting the outside voice output, surface every
point where it disagrees with this skill's own findings BEFORE asking anything:

```
CROSS-MODEL TENSION:
  [Topic]: Primary pass said X. Outside voice says Y. [Present both perspectives
  neutrally. State what context you might be missing that would change the answer.]
```

**User decides.** Outside voice findings are advisory — do NOT auto-apply them, even
when you agree. For each substantive tension point, AskUserQuestion (with your
recommendation + reason):
- A) Accept outside voice (apply change)
- B) Keep current approach
- C) Investigate deeper
- D) Record as a TODO in TODOS.md for later

Cross-model agreement is a strong signal, not permission to act — the user decides.
If the user chooses B, the current approach stands — do not re-argue.
No divergence → "No divergence — outside voice agrees with primary review."

**Carry the perspective into the plan.** plan.md is not written yet at this step (Step 6.2
writes it). Do NOT try to Edit a file that does not exist. Instead, hold the substance in the
draft and include a `## Cross-Model Perspective` section when Step 6.2 writes plan.md,
capturing the second opinion's independent cold read —
steelman, key insight, challenged premise — verbatim or close paraphrase, and note which
tensions the user accepted vs kept. If the outside voice did NOT run (disabled / unavailable),
there is no Cross-Model Perspective — do NOT write an empty section. Place it just before any `## PARAX REVIEW REPORT` a later
review will append (it is written before reviews run, so it simply sits in the plan body).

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
branch=$(git branch --show-current)
# On a detached HEAD the key degrades to "unknown", filing an orphan plan under a name
# that collides with every other detached run. Stop hard instead.
if [ -z "$branch" ]; then
  echo "PLAN: DETACHED_HEAD"; exit 1
fi
user=$(git config user.name)
branch_safe=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts branch "$branch")
# Collision guard: equal keys, or one nested as a suffix of the other (a-b vs b — the
# globs eat each other), cross-file two branches' plans. Stop before filing.
COLLIDING=$(git for-each-ref refs/heads --format='%(refname:short)' | while read -r b; do
  k=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts branch "$b")
  if [ "$k" = "$branch_safe" ] || [ "${k%-$branch_safe}" != "$k" ] || [ "${branch_safe%-$k}" != "$branch_safe" ]; then
    echo "$b"
  fi
done)
if [ "$(echo "$COLLIDING" | grep -c .)" -gt 1 ]; then
  echo "KEY_COLLISION: $COLLIDING"; exit 1
fi
user_safe=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts "$user")
ts=$(date +%Y%m%d-%H%M%S)
plan_id="${user_safe}-${branch_safe}-plan-${ts}"
plan_file="$HOME/.parax/projects/<slug>/${plan_id}.md"
```

`PLAN: DETACHED_HEAD` printed → STOP: "Detached HEAD — switch to a branch first;
the plan is keyed by branch." `KEY_COLLISION` printed → STOP: "Branches <list>
collide around key <branch_safe> — rename one (`git branch -m <old> <new>`) so
each requirement keys apart, then re-run."

The filename format is `{USER}-{BRANCH}-plan-{YYYYMMDD}-{HHMMSS}`.
On `main`? The plan keys to `main` — allowed, but several plans on main pile up
together; be on a feature branch if you want each requirement keyed apart.

Write the plan directly at `$plan_file` (a flat file in the parax project dir
`~/.parax/projects/<slug>/` — NOT a bare `plan.md` in the repo). There is NO frontmatter — the file starts with an optional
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

Read the plan file back (LLM-read, not script-enforced — there is no programmatic
validator). Confirm it is readable and communicates an identifiable requirement and a
chosen direction — as concepts found anywhere in the body, not a checklist of headings.
The 10 sections (Problem Statement, Motivation, Constraints, Narrowest Wedge, Non-goals,
Premises, Recommended Approach, Risks & Drawbacks, Dependencies, Open Questions) are the
writing template: include the ones that apply; a section with nothing to say may be
marked "none" or omitted. A missing heading is never "structurally broken".
- **readback OK + user's explicit nod** → done. The plan file is the living design doc;
  downstream reviews edit its body; a standalone plan-review / plan-eng-review / codex
  run appends the `## PARAX REVIEW REPORT` section (delete-old-write-new), while autoplan
  logs to the ledger instead.
- **too thin to identify a requirement or direction** → tell the user it is thin and ask
  whether to revise or keep it. Do NOT delete it for missing headings.
- **user walks away** → delete the plan file, exit with zero traces.

### 6.4 (Optional) Learnings

Only if this session produced a durable insight (see Capture learnings below).

### 6.5 Exit

plan.md passed readback and the user approved it. The plan file on disk is the artifact;
downstream skills locate it by branch.

