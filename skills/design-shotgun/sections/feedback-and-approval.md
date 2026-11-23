<!-- AUTO-GENERATED from design-shotgun/sections/feedback-and-approval.md.tmpl — do not edit directly -->
## Visual Selection and Approval

When a failed item is removed with user agreement, show the retained nonempty label list before comparison.
If every image failed, regenerate or stop; there is nothing to compare or approve.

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

## Optional Plan Writeback

After strict approval and approved Taste have both been consumed, Read the selected PNG and retain
its confirmed direction and constraints. Ask a separate writeback question. Even a Plan already used
as input needs this permission. If declined, keep the design result and proceed to Learning without
changing a Plan. If accepted, identify the user's exact selected Plan and read it:

```bash
bun ${PARAX_ROOT}/bin/parax-plan.ts read-published "$PLAN_FILE" || exit $?
```

Retain `PLAN_SNAPSHOT` and its `planPath` as `PLAN_FILE`. Then prepare the one business revision:

```bash
bun ${PARAX_ROOT}/bin/parax-plan.ts prepare-revision "$PLAN_FILE" || exit $?
```

Retain the exact returned `PLAN_TEMP`, then immediately read:

```bash
bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP" || exit $?
```

Consume this latest complete snapshot. Merge the strict approval and exact selected PNG into the
complete final mockup list; preserve unrelated screens and all still-valid constraints. Notes-only
changes preserve the current image path and direction. Removing a screen needs explicit confirmation.
Reserve a managed JSON input and retain its exact path:

```bash
PLAN_TMP_DIR="${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"
mkdir -p "$PLAN_TMP_DIR"
APPROVED_MOCKUPS_INPUT=$(mktemp "$PLAN_TMP_DIR/approved-mockups.XXXXXXXX.json")
printf 'APPROVED_MOCKUPS_INPUT=%s\n' "$APPROVED_MOCKUPS_INPUT"
```

Use Write to save the complete list, not just this selection:

```json
{"mockups":[{"screen":"<screen>","path":"<exact approved PNG>","direction":"<confirmed direction>","notes":"<all still-valid constraints>"}]}
```

```bash
bun ${PARAX_ROOT}/bin/parax-plan.ts replace-mockups "$PLAN_TEMP" "$APPROVED_MOCKUPS_INPUT" || exit $?
bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP" || exit $?
```

Compare the strict `approvedMockups` with the complete intended list before publication:

```bash
bun ${PARAX_ROOT}/bin/parax-plan.ts publish-revision "$PLAN_FILE" "$PLAN_TEMP" || exit $?
bun ${PARAX_ROOT}/bin/parax-plan.ts read-published "$PLAN_FILE" || exit $?
```

Verify the published path and full mockup list, then remove the consumed temporary input. A writer or
reader failure preserves prior successful artifacts and stops at that boundary. Finish a missing
reader after a confirmed write; do not replay an unconfirmed write. This publication changes only
Approved Mockups, not Proposed DESIGN.md, root DESIGN.md, application code, or root TODOS.md.
