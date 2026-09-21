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

Use the entry's complete confirmed briefs, exact design directory, and current original-label/path list.
Keep those inputs and every actual command result through this loop. The entry determines its count
and direction differences. All formal images are `variant-<LABEL>.png` in the selected directory under
`${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/designs/`.

Check the Codex image backend with `command -v codex`. For each complete brief, run:

```bash
bun ${PARAX_ROOT}/bin/parax-design.ts imagegen \
  --brief "<complete confirmed brief>" \
  --output "<exact target image path>" || exit $?
```

This command uses Codex `$imagegen`, saves and validates the selected image, and returns its exact path.

Keep the current Codex authentication boundary. An explicit text-only choice skips this visual loop.
If the backend is unavailable, report the actual reason. Continue to full document confirmation without a new image approval or approved Taste.
Revisit starts from its explicitly confirmed and checked existing image list, without initial generation.

A same-day image write takes effect immediately at that path. Later failure does not undo earlier
successful images; an existing reference to that path sees the new bytes. The old approval records
its choice and feedback, not proof that old image bytes remain. An older Board's embedded images do
not establish the current disk contents. Report changed paths and the first unfinished step on failure.

### Generate and Inspect

Generate serially from the confirmed list, finishing each output before the next. Preserve labels even
when the input order changes. A file left by an earlier call is not proof of this call's success.
Use only exact successful output paths from this round, or the explicit Revisit list. A/B/C must all succeed and complete inspection before the Board. A failed item stays unfinished;
report it and offer regeneration rather than publishing a smaller comparison.

Read every actual image and compare it with its full brief: legible and correctly spelled headings,
labels and body copy; required elements in a complete layout; coherent hierarchy and a usable interface
rather than a collage. Retain one inspection result for every item:

```json
{"pass":true,"issues":""}
```

Use `{"pass":false,"issues":"<concrete issue>"}` for a failed inspection and offer regeneration.
Apply the same failed-item rule to generation and inspection failures. If inspection is unavailable,
use `pass:true` with an explicit skipped warning in `issues`; continuation proves no image quality.
An output path or successful generation never substitutes for this inspection.

### Comparison Board

Set `_DESIGN_IMAGES` to the comma-separated exact paths of the current retained list, in display
order. This list alone supplies the Board's images. Labels come from their filenames; ratings and
selection retain those identities. Publish only after each listed item passed the steps above:

```bash
bun ${PARAX_ROOT}/bin/parax-design.ts compare \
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

The Board is the chooser: Large/Grid views, original-label selection, 0–5 ratings, comments, More like
this, overall feedback, Totally different, Match my design, custom regeneration, and final Submit.
Use AskUserQuestion to show the exact `BOARD_URL` and wait for the user to rate, comment, regenerate,
or submit there and tell this conversation when finished. Include the URL on every wait; while the
Board works, do not ask for another chat preference. After the user responds, read:

```bash
DESIGN_FEEDBACK=$(bun ${PARAX_ROOT}/bin/parax-design.ts feedback read "$_DESIGN_DIR" "$BOARD_ID") || exit $?
printf '%s\n' "$DESIGN_FEEDBACK"
```

The reader returns current submitted feedback, otherwise current pending feedback, otherwise JSON
`null`. It strictly parses other-Board files before ignoring them and does not delete them. A bad
file stops the loop. Consume only this reader result. Its ratings keys must exactly match the current retained label set;
stop on a mismatch. Preferred, comment keys, and `more_like_<variant>` references must belong to that set.

- `regenerated:false`: consume `preferred`, all ratings (0 means unscored), actual comments,
  and `overall`; proceed to final confirmation.
- `regenerated:true`: retain the complete request, including `regenerateAction`; preferred may
  be null. Actions include `different`, `match`, `more_like_<variant>`, `custom`, and user text.
- JSON `null`: use an explicit choice or regeneration request from the direct reply. Otherwise keep
  waiting. A direct reply needs no feedback file.

When the user explicitly rejects an exact displayed image, confirm the rejection and any reason before
updating Taste. The same confirmation can cover rejection and its reason; reuse that answer rather
than asking again. This may happen before any final choice, including before regeneration:

```bash
bun ${PARAX_ROOT}/bin/parax-design.ts taste rejected "<exact rejected image path>" --reason "<confirmed reason>" || exit $?
bun ${PARAX_ROOT}/bin/parax-design.ts taste show || exit $?
```

Omit `--reason` when no reason was confirmed. Only actual `fonts: ...; colors: ...; layouts: ...;
aesthetics: ...` clauses supply dimensions; ordinary text or no reason records only the session.
Non-selection, low ratings, failed images, and regeneration do not by themselves mean rejection.
The writer retains both sides of a strong preference conflict. Show its actual conflict and confirm
the current choice, then continue the pending regeneration or final approval step.

For a pending regeneration, consume and delete only the current request after retaining its full
feedback, original briefs, original labels, and any explicitly agreed removal:

```bash
rm -- "$_DESIGN_DIR/feedback-pending.json" || exit $?
```

A direct regeneration reply has no file to delete. Merge confirmed feedback into each complete brief,
retain the same source analysis, regenerate serially at the same retained target paths, and inspect
again. Update `_DESIGN_IMAGES` only from the resulting retained list. Render without a new publication:

```bash
bun ${PARAX_ROOT}/bin/parax-design.ts compare \
  --images "$_DESIGN_IMAGES" --output "$_DESIGN_DIR/design-board.html" || exit $?
bun ${PARAX_ROOT}/bin/parax-design.ts board reload \
  "$_DESIGN_DIR" "$BOARD_ID" --open "$BOARD_URL" || exit $?
```

Reload must return confirmed `{"reloaded":true}` before opening the same URL. A refused or unconfirmed
reload stops; do not replay it. Opening failure preserves reload success: show the actual error and
exact URL for manual opening, without another reload or generation. If there is no Board because its
server could not start, show the new actual images and use chat feedback again.

The page disables inputs after acknowledged feedback. Without acknowledgment it offers the same
payload for copying. A done Board returns HTTP 409 and `This Board has already received a final choice.`
for later final or regenerate requests without changing files or state. During regeneration it polls
every two seconds, refreshes the same page on `serving`, and stops at tick 150 or a connection failure.
This does not replace the user wait and strict reader. Expiry or reader failure stops this loop.

### Confirm and Save Approval

For submitted feedback, a direct final choice after reader null, or server-start-failure chat feedback,
show the actual summary with `Preferred`, `Ratings`, `Comments`, and `Direction`. Preserve missing
ratings or comments as not supplied. Use AskUserQuestion to confirm before saving. Confirm the exact
retained label and its PNG; no wait or summary is itself a design finding or counted design decision.

Reserve a managed semantic input:

```bash
PLAN_TMP_DIR="${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"
mkdir -p "$PLAN_TMP_DIR"
DESIGN_APPROVAL_INPUT=$(mktemp "$PLAN_TMP_DIR/design-approval.XXXXXXXX.json")
printf 'DESIGN_APPROVAL_INPUT=%s\n' "$DESIGN_APPROVAL_INPUT"
```

Use Write at that exact path with only these three fields:

```json
{"approved_variant":"<retained A–H label>","feedback":"<confirmed feedback>","screen":"<screen>"}
```

Then write and strictly read:

```bash
bun ${PARAX_ROOT}/bin/parax-design.ts approval write "$_DESIGN_DIR" "$DESIGN_APPROVAL_INPUT" || exit $?
DESIGN_APPROVAL=$(bun ${PARAX_ROOT}/bin/parax-design.ts approval read "$_DESIGN_DIR") || exit $?
printf '%s\n' "$DESIGN_APPROVAL"
```

TypeScript validates the selected image, derives the date and branch, atomically writes, and strictly
reads the five fields `approved_variant`, `feedback`, `date`, `screen`, and `branch`. Verify that
readback matches the confirmed label, feedback, and screen; combine it with the exact directory to
identify `variant-<approved_variant>.png`. Only then remove `DESIGN_APPROVAL_INPUT`.

Only after this round's strict approval read succeeds, update Taste using the exact selected PNG:

```bash
bun ${PARAX_ROOT}/bin/parax-design.ts taste approved "<exact approved image path>" --reason "<confirmed reason>" || exit $?
bun ${PARAX_ROOT}/bin/parax-design.ts taste show || exit $?
```

The same optional-reason and actual-dimension rules apply. Reading an existing approval as input does
not record another approval session. A Taste write or read failure preserves previous successful
steps and stops this loop or subsequent publication. If the write succeeded, finish only `taste show`;
if its result is unconfirmed, report that and do not replay the update. Keep and resolve both sides
of any reported conflict with the user before returning to the entry's next step.

Return the strict approval, exact selected PNG, confirmed direction and still-valid constraints to
the entry. On any write/read failure preserve the actual successful steps and stop before its next
action. If a writer succeeded and only readback is unfinished, run that reader rather than replaying
the writer. An unconfirmed write result is not permission to repeat it.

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

Use the project-root result already obtained during intake through this parser:

```bash
bun ${PARAX_ROOT}/bin/parax-design.ts system check
```

Exit zero with `status:"missing"` is the optional no-data state. Exit zero with
`status:"canonical"` returns the validated `digest`, `project`, complete `content`, and all eight
fixed `sections`. Any nonzero result means an existing candidate is malformed or unreadable: stop instead
of treating it as absent. Do not read root `DESIGN.md` directly.

When a Plan is selected, use `PLAN_SNAPSHOT.proposedDesign` and
`PLAN_SNAPSHOT.approvedDesignDirection` from the shared one-call parser. `null` means that exact
source is absent. Do not reopen the durable Plan or call separate section readers because that could
mix concurrent Plan versions.

The fixed machine structure is `Product Context`, `Aesthetic Direction`, `Typography`,
`Color`, `Spacing`, `Layout`, `Motion`, and `Decisions Log` in that order. Semantic body
text follows the user's language. Root and Plan sources may match, differ, or be independently
absent. A conflict requires an explicit source decision; never choose the newest file or silently
overwrite either source. Replacing root `DESIGN.md` binds the confirmed preview to its `base_digest`.

At final publication, start from the validated `system check` result and the selected
Plan's strict snapshot when applicable. Merge every still-valid section body with the confirmed
proposal and actual approved-image values. Stage one temporary JSON object with exactly these fields in order:
`project`, `product_context`, `aesthetic_direction`, `typography`, `color`, `spacing`,
`layout`, `motion`, and `decision`. The nested `decision` has only `date`, `decision`, and
`rationale`. Record only confirmed design choices and their rationale in `decision`.
Keep confirmation and publication progress in the conversation, outside the document.
Section values are semantic bodies, without formal headings. TypeScript renders the
fixed Markdown structure, preserves every existing Decisions Log row in order, and appends the
approved decision. Use a managed temporary input path, retained as `DESIGN_SYSTEM_STAGED` for root
output or `DESIGN_PROPOSAL_INPUT` for Plan output.

In root-output mode, render the complete candidate with the same semantic input:

```bash
DESIGN_SYSTEM_STAGED="<managed-design-system-input.json>" \
  bun ${PARAX_ROOT}/bin/parax-design.ts system render
```

Require success and `status:"preview"`. Retain its full content, target, digest, and base_digest.
Present the returned `content` in full and verbatim; do not retype, shorten, or reconstruct it from
the proposal. Show the exact output target, confirmed decisions, and remaining constraints alongside
that unchanged preview. In Plan-output mode, show the complete merged semantic proposal, including the still-valid proposed
system and existing Decisions Log rows, plus the confirmed visual direction when applicable.
Obtain one final document confirmation before creating a Plan revision or writing root DESIGN.md.
Reuse previously confirmed choices. If changes are requested, revise and show the complete result;
retain the successful image, approval, and Taste while waiting. Do not publish an unconfirmed document.

**Root output:** use the confirmed preview's actual `base_digest` as
`DESIGN_SYSTEM_EXPECTED_DIGEST` when the file exists; omit it only for the confirmed missing-file
case. Use exactly one approval mode and the same semantic input that produced the approved preview:

```bash
DESIGN_SYSTEM_STAGED="<same-managed-design-system-input.json>" \
DESIGN_APPROVAL_RUN_DIR="<exact-approved-design-directory>" \
DESIGN_SYSTEM_EXPECTED_DIGEST="<confirmed-preview-base_digest>" \
bun ${PARAX_ROOT}/bin/parax-design.ts system write
```

For confirmed text-only output, replace the approval-directory variable with
`DESIGN_SYSTEM_TEXT_APPROVED=true`. After confirmed write success, run `parax-design.ts system check`
and compare its canonical target, digest, and complete content with the preview. A changed base,
invalid existing file, failed writer, or mismatched readback stops publication at the actual error.
Do not choose a fresh digest and replay the old confirmation.

**Plan output:** publish only the exact selected `PLAN_FILE`. Prepare after final confirmation:

```bash
bun ${PARAX_ROOT}/bin/parax-plan.ts prepare-revision "$PLAN_FILE" || exit $?
```

Retain the returned exact `PLAN_TEMP`, then execute:

```bash
bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP" || exit $?
bun ${PARAX_ROOT}/bin/parax-plan.ts replace-design-proposal "$PLAN_TEMP" "$DESIGN_PROPOSAL_INPUT" || exit $?
bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP" || exit $?
```

Compare `proposedDesign` with the complete confirmed proposal and ordered decision history. The
writer owns the unique Proposed DESIGN.md node and its four-tilde Markdown fence. For the visual
path only, stage nonempty semantic text at the managed `DESIGN_DIRECTION_INPUT`: exact approved
directory and PNG, confirmed feedback, specific typography/color/spacing values, and all still-valid
direction constraints. Do not include an outer Plan heading. Then execute:

```bash
bun ${PARAX_ROOT}/bin/parax-plan.ts replace-design-direction "$PLAN_TEMP" "$DESIGN_DIRECTION_INPUT" || exit $?
bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP" || exit $?
```

Compare `approvedDesignDirection` with the same image and confirmed constraints. The text-only path
preserves the existing image-direction node and creates no new visual approval. A content mismatch
stops before publishing. Once all applicable readbacks match:

```bash
bun ${PARAX_ROOT}/bin/parax-plan.ts publish-revision "$PLAN_FILE" "$PLAN_TEMP" || exit $?
bun ${PARAX_ROOT}/bin/parax-plan.ts read-published "$PLAN_FILE" || exit $?
```

Verify the published path, complete proposed system, and applicable direction, then clear consumed
temporary inputs. Plan output leaves root DESIGN.md unchanged. Retain every confirmed successful
step on failure. When only a reader is unfinished, finish it instead of replaying the writer; an
unconfirmed write result is not authority to repeat publication.

After the applicable writer and strict reader succeed, return to the main template for Learning
and exact-path handoff. A pending final confirmation or failure keeps earlier images, approvals,
and Taste intact and leaves publication unfinished.
