<!-- AUTO-GENERATED from design-shotgun/sections/feedback-and-approval.md.tmpl — do not edit directly -->
## Visual Selection and Approval

For new generation, use the confirmed complete briefs (including source analysis for improvement),
count/spend, exact directory and original labels. Reuse the successful entry capability check. After
inspection and before opening the Board, show each actual retained image inline and report successes
and failures; selection happens on the Board. For initial Revisit, use the confirmed existing images
directly at Comparison Board. Revisit regeneration first needs the agreed reference use and briefs.

### Design Setup

An explicit text-only choice skips this visual loop. On Revisit, go directly to the Comparison Board
with the confirmed and checked existing images. The image backend is needed only if regeneration is requested.

At the entry, only check the image capability and keep that result. Generate only after the entry's
complete design brief, exact design directory, and original-label/path list are confirmed, reusing this
round's successful capability check. Keep those inputs and every actual command result through this
loop. The entry determines its count and direction differences. All formal images, the Board, its
feedback, and the approval live in this run's design directory under
`${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/designs/`. Only images use `variant-<LABEL>.png`. The Board is `design-board.html`,
and the approval is `approved.json`. Taste lives in
`taste-profile.json` in the same project directory.

If no capability result was retained at entry, check the Codex image backend with `command -v codex`. Pass each complete brief as one single-quoted Bash argument. Write any apostrophe in the brief as `'\''`:

```bash
bun "${PARAX_ROOT}/bin/parax-design.ts" imagegen \
  --brief '<complete confirmed brief>' \
  --output "<exact target image path>" || exit $?
```

This command uses Codex `$imagegen`, saves and validates the selected image, and returns its exact path.

Keep the current Codex authentication boundary. If the backend is unavailable, report the actual reason. Retain the confirmed briefs and stop at the unfinished visual step. Without images, there is no completed design selection.

A same-day image write takes effect immediately at that path. Later failure does not undo earlier
successful images; an existing reference to that path sees the new bytes. The old approval records
its choice and feedback, not proof that old image bytes remain. An older Board's embedded images do
not establish the current disk contents. Report changed paths and the first unfinished step on failure.

### Generate and Inspect

Generate the variants in parallel: dispatch one subagent per variant, each using this host's
image entry above with its own complete brief and exact target path. Each subagent generates its
image, inspects it as described below, and retries within these limits: when rate-limited, wait a few
seconds and retry, at most 3 times; when the command succeeds but the output is missing or empty,
retry once; when inspection fails, regenerate once. Wait for every subagent's actual result. If every
variant failed, switch to generating them one by one in order and tell the user.

Preserve labels even when the input order changes. A file left by an earlier call is not proof of this
call's success. Use only exact successful output paths from this round, or the explicit Revisit list.
Only after explicit user agreement, remove an item whose retries are exhausted from the current
list. Keep a nonempty list and preserve every retained original label and exact target path. Leave
existing PNGs on disk. For example, removing failed B from A/B/C leaves A/C, and selecting C still
means variant-C.png.

Read every actual image and compare it with its full brief: headings, labels and body copy are legible
with no misspellings; every required element is present; the layout and interface are coherent and
look like a real product interface rather than a collage. A concrete problem counts as a failed
inspection: regenerate that image. Retain one inspection result for every item:

```json
{"pass":true,"issues":""}
```

Use `{"pass":false,"issues":"<concrete issue>"}` for a failed inspection. Apply the same retry and failed-item rules to generation and inspection failures. If inspection is unavailable,
use `pass:true` and explain the skipped check in `issues`. The image can still go on the Board; its quality is unchecked.
An output path or successful generation never substitutes for this inspection.

### Comparison Board

Set `_DESIGN_IMAGES` to the comma-separated exact paths of the current retained list, in display
order. This list alone supplies the Board's images. Labels come from their filenames; ratings and
selection retain those identities. Publish the retained images after following the steps above:

```bash
bun "${PARAX_ROOT}/bin/parax-design.ts" compare \
  --images "$_DESIGN_IMAGES" --output "$_DESIGN_DIR/design-board.html" --serve || exit $?
```

The CLI writes self-contained HTML, starts or attaches to the project's background daemon, publishes
this Board, opens its URL, and returns. Stdout has two separate JSON objects: the render result
`{"outputPath":"...","variants":<actual count>}`, then the publication result
`{"id":"...","url":"...","sourceDir":"..."}`. Retain the exact `id` as `BOARD_ID`,
`url` as `BOARD_URL`, and verify `sourceDir` equals this directory. HTML alone is not publication.

Successful publication replaces older Boards for this directory only after full validation. Other
directories remain available. Capacity, active-version conflicts, invalid discovery, and HTML or
publication errors stop at their actual failure. An old URL is not evidence of new publication.
If the Board server cannot start, Read the actual images and collect a chat choice and feedback with
AskUserQuestion, then follow the same confirmation and approval below.

### Wait and Read Feedback


With no published Board, skip the URL wait and feedback read. Use the chat reply for the rejection,
regeneration or final confirmation below. With a published Board, the Board is the chooser: Large/Grid views, original-label
selection, 0–5 ratings, comments, More like this, overall feedback, Totally different, Match my design, custom regeneration, and final Submit.
Use AskUserQuestion to show the exact `BOARD_URL` and wait for the user to rate, comment, regenerate,
or submit there and tell this conversation when finished. Include the URL on every wait; while the
Board works, do not ask for another chat preference. After the user responds, read:

```bash
DESIGN_FEEDBACK=$(bun "${PARAX_ROOT}/bin/parax-design.ts" feedback read "$_DESIGN_DIR" "$BOARD_ID") || exit $?
printf '%s\n' "$DESIGN_FEEDBACK"
```

The reader returns current submitted feedback, otherwise current pending feedback, otherwise JSON
`null`. It strictly parses other-Board files before ignoring them and does not delete them. A bad
file stops the loop. Consume only this reader result. Ratings may cover only some retained images. Leave missing ratings as not supplied.
Stop if a supplied rating, choice, comment key, or `more_like_<variant>` reference names a label outside the retained set.

- `regenerated:false`: consume `preferred`, all ratings (0 means unscored), actual comments,
  and `overall`; proceed to final confirmation.
- `regenerated:true`: retain the complete request, including `regenerateAction`; preferred may
  be null. Actions include `different`, `match`, `more_like_<variant>`, `custom`, and user text.
  When the request names a source variant for each design element, carry those choices into the new
  brief using the original labels. Use the mapping in `remixSpec` when the request supplies one.
- JSON `null`: use an explicit choice or regeneration request from the direct reply. Otherwise keep
  waiting. A direct reply needs no feedback file.

When the user explicitly rejects an exact displayed image, confirm the rejection and any reason before
updating Taste. The same confirmation can cover rejection and its reason; reuse that answer rather
than asking again. This may happen before any final choice, including before regeneration:

```bash
bun "${PARAX_ROOT}/bin/parax-design.ts" taste rejected "<exact rejected image path>" --reason '<confirmed reason>' || exit $?
bun "${PARAX_ROOT}/bin/parax-design.ts" taste show || exit $?
```

For either Taste command, pass the confirmed reason as one single-quoted Bash argument. Write an
apostrophe as `'\''`. Omit `--reason` when no reason was confirmed. Only actual `fonts: ...; colors: ...; layouts: ...;
aesthetics: ...` clauses supply dimensions; ordinary text or no reason records only the session.
`taste show` returns the liked and explicitly disliked fonts, colors, layouts, and aesthetics, with
confidence decayed at read time. Non-selection, low ratings, failed images, and regeneration do not by
themselves mean rejection. If the Taste write or read fails, report the error,
keep the rejection and continue with regeneration or final confirmation.

For a pending regeneration, consume and delete only the current request after retaining its full
feedback, original briefs, original labels, and any explicitly agreed removal:

```bash
rm -- "$_DESIGN_DIR/feedback-pending.json" || exit $?
```

A direct regeneration reply has no file to delete. Merge confirmed feedback into each complete brief,
retain the same source analysis, regenerate at the same retained target paths with this entry's
generation rule above, and inspect again. Update `_DESIGN_IMAGES` only from the resulting retained list.
Without a Board, show the regenerated images in chat and collect the next decision there.
Only with a published Board, render without a new publication and reload the same Board:

```bash
bun "${PARAX_ROOT}/bin/parax-design.ts" compare \
  --images "$_DESIGN_IMAGES" --output "$_DESIGN_DIR/design-board.html" || exit $?
bun "${PARAX_ROOT}/bin/parax-design.ts" board reload \
  "$_DESIGN_DIR" "$BOARD_ID" || exit $?
```

On `{"reloaded":true}`, wait for feedback at the same URL. If the reload is refused or unconfirmed, stop; do not replay it.
If the page did not acknowledge feedback, the user can copy it into the chat. Keep an acknowledged
final choice. Expiry or reader failure stops this Board loop.

### Confirm and Save Approval

When the caller supplies an existing approval as input, use the approval read command below with its
exact design directory. Use the returned label to locate the selected PNG. Reading that choice does
not create a new approval or update Taste.

For submitted feedback, a direct final choice after reader null, or server-start-failure chat feedback,
show the actual summary with `Preferred`, `Ratings`, `Comments`, and `Direction`. Preserve missing
ratings or comments as not supplied. Use AskUserQuestion to confirm before saving. Confirm the exact
retained label and its PNG; no wait or summary is itself a design finding or counted design decision.

Reserve a managed semantic input:

```bash
PLAN_TMP_DIR="${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"
mkdir -p "$PLAN_TMP_DIR" || exit $?
DESIGN_APPROVAL_INPUT=$(mktemp "$PLAN_TMP_DIR/design-approval.XXXXXXXX.json") || exit $?
printf 'DESIGN_APPROVAL_INPUT=%s\n' "$DESIGN_APPROVAL_INPUT"
```

Use Write at that exact path with only these three fields:

```json
{"approved_variant":"<retained A–H label>","feedback":"<confirmed feedback>","screen":"<screen>"}
```

Save the approval and use the verified object returned by the writer:

```bash
DESIGN_APPROVAL=$(bun "${PARAX_ROOT}/bin/parax-design.ts" approval write "$_DESIGN_DIR" "$DESIGN_APPROVAL_INPUT") || exit $?
printf '%s\n' "$DESIGN_APPROVAL"
```

TypeScript validates the selected image, derives the date and branch, atomically writes, and strictly
reads the five fields `approved_variant`, `feedback`, `date`, `screen`, and `branch`. Verify that
readback matches the confirmed label, feedback, and screen; combine it with the exact directory to
identify `variant-<approved_variant>.png`. Only then remove `DESIGN_APPROVAL_INPUT`.
If the write was confirmed but its return was lost, use `bun "${PARAX_ROOT}/bin/parax-design.ts" approval read "$_DESIGN_DIR"`.

Only after this round's strict approval read succeeds, handle Taste before returning to the entry.
Read the current preferences:

```bash
bun "${PARAX_ROOT}/bin/parax-design.ts" taste show || exit $?
```

When the approved choice conflicts with an existing strong preference, explain the conflict and ask
the user whether to update the long-term preference or use this choice only this time. Only this
time: keep the saved approval and write no Taste. Update, or no conflict: record the approval with the
exact selected PNG and read it back:

```bash
bun "${PARAX_ROOT}/bin/parax-design.ts" taste approved "<exact approved image path>" --reason '<confirmed reason>' || exit $?
bun "${PARAX_ROOT}/bin/parax-design.ts" taste show || exit $?
```

The same optional-reason and actual-dimension rules apply. Reading an existing approval as input does
not record another approval session. If the conflict check, Taste write, or readback fails, report
its error, skip the remaining Taste operation and return the approved image. Do not update preferences
without the conflict check. If you later resume a confirmed Taste write, run only `taste show`.

Return the strict approval, exact selected PNG, confirmed direction and still-valid constraints to
the entry. If required approval fails, report the error and keep the images; do not hand off an
unverified approval. An unconfirmed write result is not permission to repeat it.

## Approved Result

Use the strict approval's selected label to Read the exact PNG. Retain its confirmed direction,
feedback, notes and still-valid constraints. Consume the actual applicable Taste result, including
an explicitly skipped long-term update or reported failure. When another skill invoked Shotgun,
go directly to Step 3 for Learning and return this result; skip the standalone question and Plan writes.

Standalone: ask one next-step question unless the user already decided. Offer:

- A: refine the exact approved PNG and its confirmed direction using the current constraints and
  requested changes. Retain the original source analysis when applicable. Confirm amended briefs and
  spend, then return to generation, Board feedback and approval.
- B: recommend `/parax:design-html` without invoking it; continue to Step 3.
- C: write the approval to the formal Plan the user selects below.
- D: finish with Learning and handoff at Step 3.

## Optional Plan Writeback

Only for C: reuse an exact path already authorized for this writeback. If the user agreed to write
but did not name the target, use the candidate-listing branch below and ask only which Plan.
A background path, carried input or default/newest candidate does not authorize that target. Use
only the exact authorized path or the candidate the user selects; skip default selection for C.

If the consumer allows standalone work and the user has explicitly chosen to complete this task
from direct requirements or an exact non-Plan source, use that consumer's existing standalone branch
and inputs. Do not run Plan discovery for that choice. An already adopted primary Plan remains
binding for its task when the user supplies supplementary non-Plan material; consume that material
through the consumer's existing input rules. If the user explicitly changes the requirement source,
follow the consumer's existing source-change rules. Dedicated Plan review and orchestration still
require a formal Plan.

**Select the exact project Plan once.** For work that needs Plan selection, apply this precedence in order:

1. If the user explicitly names a Plan path for this invocation, set `PLAN_FILE` to that exact path.
2. Otherwise, if the user asks to list Plans, says the selected or carried Plan is not the right one, or
   asks for an older Plan, use the candidate-listing block below, even when this workflow already
   carries a path.
3. Otherwise, if this workflow already carries an exact `PLAN_FILE` from an upstream step or the
   current session, keep it. Do not scan again.
4. Otherwise run the deterministic default-selection block. It selects the most recently modified
   canonical Plan for the current branch; when the branch has none, the most recently modified
   canonical Plan in the whole project. Equal modification times go to the later full path. It then
   strictly reads that exact path.

Published filenames separate the author and branch with `--`:
`{user}--{branch}-plan-{YYYYMMDD}-{HHMMSS}.md`. The branch search matches the complete branch
segment after that separator; never infer a branch from an ambiguous author/branch boundary.

An explicit or carried path that cannot be read is an error. Follow the failure handling below;
silently replacing it would act on a different requirement.

```bash
# PARAX_PLAN_DEFAULT_SELECTION_BEGIN
PLAN_DIR="${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG"
_PLAN_DIR_PRESENT=$(bun -e '
  try {
    require("node:fs").statSync(process.argv[1]);
    console.log("yes");
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
  }
' "$PLAN_DIR") || exit $?
PLAN_BRANCH="${_BRANCH:-$(git branch --show-current 2>/dev/null || true)}"
PLAN_FILE=""
if [ -n "$PLAN_BRANCH" ] && [ -n "$_PLAN_DIR_PRESENT" ]; then
  PLAN_BRANCH_KEY=$(bun "${PARAX_ROOT}/bin/parax-slug.ts" branch "$PLAN_BRANCH") || exit $?
  _PLAN_CANDIDATES=$(find "$PLAN_DIR/" -maxdepth 1 -type f -name "*--$PLAN_BRANCH_KEY-plan-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9].md" -print) || exit $?
  PLAN_FILE=$(
    printf '%s\n' "$_PLAN_CANDIDATES" |
      LC_ALL=C grep -E '/[A-Za-z0-9._]+(-[A-Za-z0-9._]+)*--[a-z0-9]+(-[a-z0-9]+)*-plan-[0-9]{8}-[0-9]{6}\.md$' |
      LC_ALL=C sort -r |
      {
        _PLAN_NEWEST=""
        while IFS= read -r _PLAN_CANDIDATE; do
          if [ -z "$_PLAN_NEWEST" ] || [ "$_PLAN_CANDIDATE" -nt "$_PLAN_NEWEST" ]; then
            _PLAN_NEWEST="$_PLAN_CANDIDATE"
          fi
        done
        printf '%s\n' "$_PLAN_NEWEST"
      }
  )
fi
if [ -z "$PLAN_FILE" ] && [ -n "$_PLAN_DIR_PRESENT" ]; then
  _PLAN_CANDIDATES=$(find "$PLAN_DIR/" -maxdepth 1 -type f -name '*--*-plan-*.md' -print) || exit $?
  PLAN_FILE=$(
    printf '%s\n' "$_PLAN_CANDIDATES" |
      LC_ALL=C grep -E '/[A-Za-z0-9._]+(-[A-Za-z0-9._]+)*--[a-z0-9]+(-[a-z0-9]+)*-plan-[0-9]{8}-[0-9]{6}\.md$' |
      LC_ALL=C sort -r |
      {
        _PLAN_NEWEST=""
        while IFS= read -r _PLAN_CANDIDATE; do
          if [ -z "$_PLAN_NEWEST" ] || [ "$_PLAN_CANDIDATE" -nt "$_PLAN_NEWEST" ]; then
            _PLAN_NEWEST="$_PLAN_CANDIDATE"
          fi
        done
        printf '%s\n' "$_PLAN_NEWEST"
      }
  )
fi
if [ -z "$PLAN_FILE" ]; then
  printf 'NO_PLAN\n'
else
  PLAN_SNAPSHOT=$(bun "${PARAX_ROOT}/bin/parax-plan.ts" \
    read-published "$PLAN_FILE") || {
    _PLAN_READ_EXIT=$?
    printf 'Plan read failed: %s\n' "$PLAN_FILE" >&2
    exit "$_PLAN_READ_EXIT"
  }
  printf 'PLAN_SELECTED=%s\n' "$PLAN_FILE"
  printf '%s\n' "$PLAN_SNAPSHOT"
fi
# PARAX_PLAN_DEFAULT_SELECTION_END
```

The mode's no-plan action preserves this task's required inputs. The standalone and skip exits apply
only when this task may proceed without a Plan. If this task explicitly requires a Plan and none is
available, stop only its Plan-dependent steps. Continue other independent work.

Interpret `NO_PLAN` as follows: `NO_PLAN` → continue in standalone mode; no plan-scoped checks apply.

When the default selects a Plan, check it before telling the user about it.
Confirm that the parsed Problem Statement and goal match the current request or work. A filename,
branch, timestamp, or mtime is not proof of relevance. If they match, tell the user the exact filename
and its parsed `planBase.sections.problemStatement` before continuing. This is a notice, not another
approval gate. If they do not match, treat the result as `NO_PLAN` and follow the no-plan action
above; do not open the candidate list.

When step 2 applies, run this block once. It strictly parses every canonical project Plan before
displaying choices:

```bash
# PARAX_PLAN_CANDIDATE_LIST_BEGIN
PLAN_DIR="${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG"
_PLAN_DIR_PRESENT=$(bun -e '
  try {
    require("node:fs").statSync(process.argv[1]);
    console.log("yes");
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
  }
' "$PLAN_DIR") || exit $?
_PLAN_FOUND=false
_PLAN_READ_EXIT=""
if [ -n "$_PLAN_DIR_PRESENT" ]; then
  _PLAN_CANDIDATES=$(find "$PLAN_DIR/" -maxdepth 1 -type f -name '*--*-plan-*.md' -print) || exit $?
  while IFS= read -r _PLAN_CANDIDATE; do
    _PLAN_SNAPSHOT=$(bun "${PARAX_ROOT}/bin/parax-plan.ts" \
      read-published "$_PLAN_CANDIDATE") || {
      _PLAN_READ_EXIT="${_PLAN_READ_EXIT:-$?}"
      printf 'Plan read failed: %s\n' "$_PLAN_CANDIDATE" >&2
      continue
    }
    _PLAN_FOUND=true
    printf 'PLAN_CANDIDATE=%s\n' "$_PLAN_CANDIDATE"
    bun -e '
      const {planPath, planBase: {sections: {problemStatement}}} = await Bun.stdin.json();
      console.log(JSON.stringify({planPath, planBase: {sections: {problemStatement}}}));
    ' <<< "$_PLAN_SNAPSHOT" || exit $?
  done < <(
    printf '%s\n' "$_PLAN_CANDIDATES" |
      LC_ALL=C grep -E '/[A-Za-z0-9._]+(-[A-Za-z0-9._]+)*--[a-z0-9]+(-[a-z0-9]+)*-plan-[0-9]{8}-[0-9]{6}\.md$' |
      while IFS= read -r _PLAN_CANDIDATE; do
        _PLAN_STAMP="${_PLAN_CANDIDATE##*-plan-}"
        printf '%s\t%s\n' "$_PLAN_STAMP" "$_PLAN_CANDIDATE"
      done |
      LC_ALL=C sort -r |
      cut -f2-
  )
fi
if [ "$_PLAN_FOUND" = false ]; then
  if [ -n "$_PLAN_READ_EXIT" ]; then
    exit "$_PLAN_READ_EXIT"
  fi
  printf 'NO_PLAN\n'
fi
# PARAX_PLAN_CANDIDATE_LIST_END
```

Report the path and diagnostic for each Plan that failed to read. If other Plans were read successfully,
show those choices even when there were read errors. If directory enumeration fails or every candidate
fails to read, follow the failure handling below. If the block returns `NO_PLAN`, follow this mode's
no-plan action above.

For a successful, nonempty list, show each exact path with its parsed `planBase.sections.problemStatement`
and ask the user which Plan to use. Set `PLAN_FILE` to the path they choose.
Never choose a candidate by position, modification time, or `Supersedes`.

For an explicit path, a carried path, or a path chosen from the candidate list, strictly read that path
with the block below. The default-selection block already returned its strict snapshot; retain it
instead of running this block again.

```bash
PLAN_SNAPSHOT=$(bun "${PARAX_ROOT}/bin/parax-plan.ts" \
  read-published "$PLAN_FILE") || exit $?
printf '%s\n' "$PLAN_SNAPSHOT"
```

**Handle query and read failures by the current task's dependency on the Plan.**
A non-zero exit ends that query or read. Report the actual diagnostic and failing path; preserve
the non-zero result. Discard partial paths from a failed directory scan and malformed content. Do not relabel errors
as `NO_PLAN` or automatically select another Plan.
- If the Plan is optional material, skip it and continue the consumer's existing independent work.
  Ask only for missing information needed to carry out the direct request.
- If the Plan is required for the current work, stop only the steps that depend on it and continue
  independent work. Preserve the confirmed requirement and exact target. A read failure does not
  release an already adopted primary Plan's requirement.
Apply this rule to explicit paths, upstream handoffs and default discovery alike.

For independent work that has not adopted a Plan, use the consumer's existing empty path, null or
none fields and skip Plan-dependent checks, reports and writebacks. Keep the failing path in the
diagnostic only; it is not a usable Plan binding.

Only retain a snapshot for the Plan this task adopts.
Each successful `read-published` call returns one canonical JSON snapshot. Retain that complete object as
`PLAN_SNAPSHOT`, set `PLAN_FILE` from its exact `planPath`, and use only its `body` and typed
fields for this run. If an optional field is `null`, it has no content. Do not reopen the durable file, call a
second node parser, rescan after selection, or use `Supersedes` to choose a Plan. Pass the same exact
`PLAN_FILE` through every remaining stage and downstream handoff.

Use the selected `PLAN_SNAPSHOT` and its exact `planPath` as `PLAN_FILE`. Without an applicable target,
keep the approved images, report no writeback, recommend `/plan` and proceed to Step 3. Otherwise
prepare one revision:

```bash
bun "${PARAX_ROOT}/bin/parax-plan.ts" prepare-revision "$PLAN_FILE" || exit $?
```

Retain the exact returned `PLAN_TEMP`, then immediately read:

```bash
bun "${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$PLAN_TEMP" || exit $?
```

Consume this latest complete snapshot. Merge the strict approval and exact selected PNG into the
complete final mockup list; preserve unrelated screens and all still-valid constraints. Notes-only
changes preserve the current image path and direction. Removing a screen needs explicit confirmation.
Reserve a managed JSON input and retain its exact path:

```bash
PLAN_TMP_DIR="${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"
mkdir -p "$PLAN_TMP_DIR" || exit $?
APPROVED_MOCKUPS_INPUT=$(mktemp "$PLAN_TMP_DIR/approved-mockups.XXXXXXXX.json") || exit $?
printf 'APPROVED_MOCKUPS_INPUT=%s\n' "$APPROVED_MOCKUPS_INPUT"
```

Use Write to save the complete list, not just this selection:

```json
{"mockups":[{"screen":"<screen>","path":"<exact approved PNG>","direction":"<confirmed direction>","notes":"<confirmed notes and still-valid constraints>"}]}
```

```bash
bun "${PARAX_ROOT}/bin/parax-plan.ts" replace-mockups "$PLAN_TEMP" "$APPROVED_MOCKUPS_INPUT" || exit $?
bun "${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$PLAN_TEMP" || exit $?
```

Verify the returned `planPath` is the exact `PLAN_TEMP` and `approvedMockups` equals the complete intended list before publication:

```bash
bun "${PARAX_ROOT}/bin/parax-plan.ts" publish-revision "$PLAN_FILE" "$PLAN_TEMP" || exit $?
bun "${PARAX_ROOT}/bin/parax-plan.ts" read-published "$PLAN_FILE" || exit $?
```

Verify the returned `planPath` equals `PLAN_FILE` and the full list matches, then remove the consumed
input. If the writeback changes behavior, interaction or visual constraints, explain the impact on
this Plan's CASE and previous engineering review; give applicable manual `/parax:plan-case-review`
and `/parax:plan-eng-review` advice. Do not run either review. Publish only Approved Mockups.

On target, revision, write, publication or readback error, report the original diagnostic and actual
writeback status. Keep the approved images and proceed to Learning and handoff. On continuation,
reuse `PLAN_FILE`, `PLAN_TEMP` and the intended full list. After a confirmed write finish only the
missing read; if its result was unclear, read the exact target first and leave unresolved writes
unconfirmed without replaying them.
