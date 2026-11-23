<!-- AUTO-GENERATED from design-consultation/sections/visual-and-publication.md.tmpl — do not edit directly -->
## Complete Proposal

Use confirmed context, the memorable characteristic, existing system and source decisions, Taste,
actual research, and any usable independent suggestions. Present one complete coherent proposal:
aesthetic direction, decoration level, layout, palette, typography, spacing, motion, and why these
choices work together. Use concrete font roles, color hex candidates, and implementation constraints.
List 2–3 choices that follow domain conventions and at least two deliberate differences. For each,
explain the benefit, cost, and relationship to the characteristic the user wants remembered.

## Focused Adjustments

Offer acceptance with previews, a focused change, other deliberate differences, a fresh direction,
or an explicit text-only choice. Resolve one adjustment at a time. Provide 3–5 specific font candidates
with intended roles, or 2–3 complete palettes with hex values and usage. Explain concrete layout,
spacing, and motion tradeoffs. After a decision, check its fit with every other part and update the
complete proposal. Explain the impact of an unconventional pairing and honor the final choice.
Keep answers already confirmed instead of asking again.

## Three Preview Briefs

Visual previews are the default when the backend is available. Prepare three different previews of the same complete proposal,
labeled A/B/C. Each has
its own fully specified screen or composition, content, primary action, hierarchy, layout, typography,
colors, spacing, states, accessibility, responsive behavior, and motion constraints. These show the
same system in different uses, not three competing systems. Confirm the complete proposal and all
three briefs before paid generation. An explicit text-only choice or unavailable backend continues
to final document confirmation without a new image approval or approved Taste.

Retain the exact directory and the A/B/C target list:

```bash
_DESIGN_DIR="${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG/designs/design-system-$(date +%Y%m%d)"
mkdir -p "$_DESIGN_DIR"
printf 'DESIGN_DIR: %s\n' "$_DESIGN_DIR"
```

The paths are `$_DESIGN_DIR/variant-A.png`, `$_DESIGN_DIR/variant-B.png`, and
`$_DESIGN_DIR/variant-C.png`. Supply their original labels, exact paths, and complete briefs:

### Design Setup

An explicit text-only choice skips this visual loop.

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

Keep the current Codex authentication boundary. If the backend is unavailable, report the actual reason. Return to the caller: when the user has not skipped previews, the caller writes the HTML preview; when the user skipped previews, go to text confirmation. Neither produces a new image approval.

A same-day image write takes effect immediately at that path. Later failure does not undo earlier
successful images; an existing reference to that path sees the new bytes. The old approval records
its choice and feedback, not proof that old image bytes remain. An older Board's embedded images do
not establish the current disk contents. Report changed paths and the first unfinished step on failure.

### Generate and Inspect

Dispatch generation for all of the images together, each with its own complete brief and exact
target path. When a call is rate-limited, wait a few seconds and retry it, at most 3 times. Then
inspect every image.

Preserve labels even when the input order changes. A file left by an earlier call is not proof of this
call's success. Use only exact successful output paths from this round, or the explicit Revisit list.
Generate A, B and C before publishing the Board. If generation or inspection still fails
after the allowed retries, report the unfinished item and offer to regenerate it. Do not publish a smaller comparison.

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

Return the strict approval, exact selected PNG, confirmed direction and still-valid constraints to
the entry. If required approval fails, report the error and keep the images; do not hand off an
unverified approval. An unconfirmed write result is not permission to repeat it.

## Confirmed Image Values

On the visual path, after strict approval and approved Taste, Read the exact selected PNG. Identify
observable typography, color, spacing, and other design values, then merge them with the proposal's
reasons and task context. Ask about font names, exact colors, spacing, or other values that a raster
image cannot establish accurately. Write user-confirmed values as decisions, not claims of precise
image extraction. Retain the exact approved directory, PNG, and confirmed feedback. The text path
uses the full proposal directly and adds no new image direction.

## Final Document and Publication

Complete every semantic section before presenting the final document. Describe the task's purpose,
users, domain, and interface type. Explain the aesthetic direction, decoration, intended feel, and
references actually obtained during research.

Specify fonts for display, body text, labels, data, and code, including loading and type scale.
Define primary, secondary, neutral, and semantic colors with their usage and dark-mode treatment.
State the spacing base unit, density, and scale. Describe the layout, columns at each breakpoint,
maximum content width, and radius scale. Explain motion's purpose, easing, durations, and reduced-motion
behavior. Record the confirmed decision and its rationale.

Preserve still-valid existing content and Decisions Log rows in order. Root and Plan use the same
closed semantic input, and only the selected target is published.

## Design System Artifact Policy

Use the root `system check` result already obtained during intake.

Exit zero with `status:"missing"` is the optional no-data state. Exit zero with
`status:"canonical"` returns the validated `project`, complete `content`, and all eight
fixed `sections`. A failed read does not mean missing. Report the actual error, leave the root file
untouched, and continue work that does not need it. Do not read root `DESIGN.md` directly.

When a Plan is selected, use `PLAN_SNAPSHOT.proposedDesign` and `PLAN_SNAPSHOT.approvedDesignDirection`
from the shared snapshot. A `null` field is absent. If a required Plan read fails, stop the work
that depends on that Plan; do not switch targets or reopen the Plan for separate section reads.

The fixed machine structure is `Product Context`, `Aesthetic Direction`, `Typography`,
`Color`, `Spacing`, `Layout`, `Motion`, and `Decisions Log` in that order. Semantic body
text follows the user's language. Use the available root system and selected Plan as context,
and apply the user's confirmed design choices.

For root output, start from the validated `system check` result. For Plan output, start from
the selected Plan's proposal. Keep confirmed choices and any rationale or constraints that still apply.
For typography, color, and spacing, use values extracted from the approved image in place of earlier
proposal values unless the user explicitly chose a different value for the final document.
Use other available design context for relevant constraints.
Stage one temporary JSON object with exactly these fields in order:
`project`, `product_context`, `aesthetic_direction`, `typography`, `color`, `spacing`,
`layout`, `motion`, and `decision`. The nested `decision` fields, in order, are `date`, `decision`,
and `rationale`. Keep `project` and the three `decision` values on one line each, use a real
`YYYY-MM-DD` date, and keep `|` out of the decision and rationale; they become the title line and a
Decisions Log table row. Section values are semantic bodies, without formal headings. TypeScript renders the
fixed Markdown structure, preserves every existing Decisions Log row in order, and appends the approved decision.
Use a managed temporary input path, retained as `DESIGN_SYSTEM_STAGED` for root output or
`DESIGN_PROPOSAL_INPUT` for Plan output. Keep publication progress outside the document.

In root-output mode, render the complete candidate with the same semantic input:

```bash
DESIGN_SYSTEM_STAGED="<managed-design-system-input.json>" \
  bun "${PARAX_ROOT}/bin/parax-design.ts" system render
```

Require `status:"preview"`. Show its exact target and complete returned `content` verbatim,
with the confirmed decisions and remaining constraints alongside. For Plan output, show the exact `PLAN_FILE`
and the complete merged proposal, including the ordered Decisions Log from that Plan's `proposedDesign`
(if present) and this round's decision. Show the new image direction when approved this round;
otherwise show that the existing `approvedDesignDirection` stays unchanged.
Alongside either preview, point out any defaults in the candidate that the user has not explicitly confirmed.
Obtain one final document confirmation before creating a Plan revision or writing root DESIGN.md.
Reuse previously confirmed choices. If the user requests changes to root output, update the input,
run `system render` again, and show its exact target and complete returned content verbatim.
For Plan changes, apply any proposal edits to the existing JSON file at `DESIGN_PROPOSAL_INPUT` before showing the revised preview.
Show the selected path, the complete proposal based on that input, and the updated or unchanged direction.
Ask for final confirmation on the revised preview. Retain the successful image, approval, and Taste.
If the user declines publication, do not write.

**Root output:** use exactly one approval mode and the same semantic input that produced the approved preview:

```bash
DESIGN_SYSTEM_STAGED="<same-managed-design-system-input.json>" \
DESIGN_APPROVAL_RUN_DIR="<exact-approved-design-directory>" \
bun "${PARAX_ROOT}/bin/parax-design.ts" system write
```

For confirmed text-only output, replace the approval-directory variable with
`DESIGN_SYSTEM_TEXT_APPROVED=true`. The writer returns `changed` and `approvalMode`.
After it succeeds, read the published file:

```bash
bun "${PARAX_ROOT}/bin/parax-design.ts" system check
```

Require `status:"canonical"` and compare its `target` and complete `content` with the approved preview.
If only readback is unfinished or the root write is unconfirmed, use `system check` without replaying the write. A failure or mismatch leaves publication unverified; retain the confirmed choices.

**Plan output:** publish only the exact selected `PLAN_FILE`. Prepare after final confirmation:

```bash
bun "${PARAX_ROOT}/bin/parax-plan.ts" prepare-revision "$PLAN_FILE" || exit $?
```

Retain the returned exact `PLAN_TEMP`, then update its proposal:

```bash
bun "${PARAX_ROOT}/bin/parax-plan.ts" replace-design-proposal "$PLAN_TEMP" "$DESIGN_PROPOSAL_INPUT" || exit $?
```

Only when this round obtained a valid image approval, stage nonempty semantic text at the managed
`DESIGN_DIRECTION_INPUT`: exact approved directory and PNG, confirmed feedback, specific
typography/color/spacing values, and still-valid direction constraints. Omit the outer Plan heading.
Run this step only for that image approval:

```bash
bun "${PARAX_ROOT}/bin/parax-plan.ts" replace-design-direction "$PLAN_TEMP" "$DESIGN_DIRECTION_INPUT" || exit $?
```

The text-only path preserves the existing image-direction node and creates no new visual approval.
After all applicable writes, read the draft once:

```bash
bun "${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$PLAN_TEMP" || exit $?
```

Compare `proposedDesign` with the complete confirmed proposal and its ordered history. Compare
`approvedDesignDirection` with the confirmed direction or the original Plan value (including `null`)
on the text-only path. Publish only after both match:

```bash
bun "${PARAX_ROOT}/bin/parax-plan.ts" publish-revision "$PLAN_FILE" "$PLAN_TEMP" || exit $?
bun "${PARAX_ROOT}/bin/parax-plan.ts" read-published "$PLAN_FILE" || exit $?
```

Verify the published path and both nodes against the confirmed result, then clear consumed temporary inputs.
Plan output leaves root DESIGN.md unchanged. On failure, report the error and retain completed steps.
If the proposal succeeded and the image direction is unfinished, finish only the direction.
If a node write is unconfirmed, read the draft; if publication is unconfirmed, read the selected published Plan.
If only a read is unfinished, finish that read; do not repeat a write automatically.

After the applicable writer and strict reader succeed, return to the main template for Learning
and exact-path handoff. A pending final confirmation or failure keeps earlier images, approvals,
and Taste intact and leaves publication unfinished.
