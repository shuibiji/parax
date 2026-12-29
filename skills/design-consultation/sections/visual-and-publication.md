<!-- AUTO-GENERATED from design-consultation/sections/visual-and-publication.md.tmpl — do not edit directly -->
## Complete Proposal

Use confirmed product context and the memorable characteristic, applicable system and Plan constraints,
prior preferences, actual research and any independent suggestions received. Present one coherent proposal with reasons:
aesthetic direction, decoration, layout, palette with hex values, typography (three named fonts, their
roles and why), spacing (numeric base unit, density and why), and motion. Show why the choices fit
together. Explain 2–3 choices familiar in this category and at least two deliberate differences: what
each gains, what it costs and why it suits this product. If repeating this project's light/dark, type
and aesthetic combination, explain why it suits this brief or propose a different combination.

Use design knowledge to make a recommendation, not a menu. Consider type-led minimalism, dense layered
patterns, retro-futurism, refined high-contrast serifs, playful shapes, editorial hierarchy, exposed
grids, geometric Art Deco, organic texture or utilitarian data layouts. Match the amount of decoration,
grid or asymmetric layout, restrained or expressive color and functional or expressive motion to use.
For example, consider Fraunces or Cabinet Grotesk for headings, Instrument Sans or Source Sans 3 for
body, Geist with tabular digits for tables, and IBM Plex Mono or JetBrains Mono for code.

Do not propose Papyrus, Comic Sans, Lobster, Impact, Jokerman, Bleeding Cowboys, Permanent Marker,
Bradley Hand, Brush Script, Hobo, Trajan, Raleway, Clash Display or Courier New body text. Do not
recommend Inter, Roboto, Arial, Helvetica, Open Sans, Lato, Montserrat, Poppins or Space Grotesk as
the primary face by default. Avoid formulaic “Built for X” or “Designed for Y” copy and the visual
patterns below. When the user names a choice, explain the tradeoff and honor their decision.

## Focused Adjustments

Offer acceptance with previews, a focused change, other deliberate differences, a fresh direction,
or text only. Resolve one adjustment at a time. For fonts give 3–5 candidates with reasons and what
each evokes; offer the HTML preview below for font specimens, then return to this font decision.
For color give 2–3 palettes with hex values and reasons. Explain which aesthetics suit this product
and its layout, spacing or motion tradeoffs. Check coherence after each change, update the full proposal
and honor the final choice. Ask whether expressive motion with a minimal or brutalist system is
intentional. Check whether color must carry a lightly decorated layout, or whether dense data needs a grid
alongside editorial layouts. Reuse confirmed choices.

## Three Preview Briefs

Default to a visual preview. For the same screen prepare A (as proposed), B (bolder), and C (more
restrained). Each brief names the confirmed product, actual page type, specific product content and
primary action, with hierarchy, layout, typography, colors, spacing, states and constraints. Confirm
the full proposal and three briefs before generation. Explicit text only goes to final document
confirmation. If the backend was unavailable and previews were not skipped, use the HTML preview below.

For image previews retain the same local day's directory for feedback, regeneration and restarting:

```bash
_DESIGN_DIR="${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG/designs/design-system-$(date +%Y%m%d)"
mkdir -p "$_DESIGN_DIR"
```

Confirm the directory and list `$_DESIGN_DIR/variant-A.png`, `$_DESIGN_DIR/variant-B.png` and
`$_DESIGN_DIR/variant-C.png`. Supply their labels, exact paths and complete briefs to the following
runtime once. Apply these checks while inspecting each image before publishing or reloading its Board:
look for unrequested purple gradient heroes, generic three-column SaaS grids with colored icon circles,
all-centered layouts with uniform spacing, Inter body type, stock-photo imagery, system-ui/-apple-system
primary fonts, gradient primary buttons and uniform bubble radii. Check fonts against confirmed choices
and available evidence, never by guessing from raster pixels. Honor explicitly requested tradeoffs.
Send concrete issues through `pass:false` and `issues`; reread regenerated images and inspect them again.
Mark unavailable checks as skipped without claiming quality. Show all three actual images inline before
asking for the first Board feedback. If the user wants another iteration, keep their chosen direction
and feedback, change what they requested through this same loop, and approve the revised direction.
After final Submit, run `compare --serve` again for a new Board ID and URL. Before final Submit,
use `board reload` on the open Board. Without a Board, continue in conversation.

### Design Setup

An explicit text-only choice skips this visual loop.

At the entry, only check the image capability and keep that result. Generate only after the entry's
complete design brief, exact design directory, and original-label/path list are confirmed, reusing this
round's successful capability check. Keep those inputs and every actual command result through this
loop. The entry determines its count and direction differences. Keep the formal images and Board in this run's design directory under
`${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/designs/`. Only images use `variant-<LABEL>.png`. The Board is `design-board.html`.
The project database stores feedback and approval by design directory and Taste once per project.

If no capability result was retained at entry, check the Codex image backend with `command -v codex`. Pass each complete brief as one single-quoted shell argument. Write any apostrophe in the brief as `'\''`:

```bash
bun "${PARAX_ROOT}/bin/parax-design.ts" imagegen \
  --brief '<complete confirmed brief>' \
  --output "<exact target image path>" || exit $?
```

This command uses Codex `$imagegen`. Keep its exit status and stdout JSON for this attempt. On success, use the validated image path.

Keep the current Codex authentication boundary. If the backend is unavailable, report the actual reason. Return to the caller: when the user has not skipped previews, the caller writes the HTML preview; when the user skipped previews, go to text confirmation. Neither produces a new image approval.

Writing an image updates that path immediately, and a later failure does not undo earlier successful images.
Report changed paths and the first unfinished step on failure.

### Generate and Inspect

Dispatch generation for all of the images together, each with its own complete brief and exact
target path. When a call is rate-limited, wait a few seconds and retry it, at most 3 times. Then
inspect every image; when inspection fails, regenerate once and inspect again.

Preserve labels even when the input order changes. Use only exact successful output paths from this round; a preexisting file is not proof of this call's success.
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
_DESIGN_BOARD=$(bun -e 'import {join} from "node:path"; console.log(join(process.argv[1], "design-board.html"))' "$_DESIGN_DIR") || exit $?
bun "${PARAX_ROOT}/bin/parax-design.ts" compare \
  --images "$_DESIGN_IMAGES" --output "$_DESIGN_BOARD" --serve || exit $?
```

The CLI writes self-contained HTML, starts or attaches to the project's background daemon, publishes
this Board, opens its URL, and returns. Stdout has two separate JSON objects: the render result
`{"outputPath":"...","variants":<actual count>}`, then the publication result
`{"id":"...","url":"...","sourceDir":"..."}`. Retain the exact `id` as `BOARD_ID`,
`url` as `BOARD_URL`, and verify `sourceDir` equals this directory. HTML alone is not publication.

Successful publication replaces older Boards for this directory only after full validation. Active Boards in other directories remain available.
At capacity the least recently used completed Board can be evicted. Capacity, active-version conflicts, invalid discovery, and HTML or
publication errors stop at their actual failure. An old URL is not evidence of new publication.
If the Board server cannot start, read the actual images and collect a chat choice and feedback with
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
`null`. It filters by boardId in the project database. Skip another Board’s record without checking its feedback fields. Invalid current feedback stops the loop. Consume only this reader result. Ratings may cover only some retained images. Leave missing ratings as not supplied.
Stop if a supplied rating, choice, comment key, or `more_like_<variant>` reference names a label outside the retained set.

- `regenerated:false`: consume `preferred`, all ratings (0 means unscored), actual comments,
  and `overall`; proceed to final confirmation.
- `regenerated:true`: retain the complete request, including `regenerateAction`; preferred may
  be null. Actions include `different`, `match`, `more_like_<variant>`, `custom`, and user text.
  When the request names a source variant for each design element, carry those choices into the new
  brief using the original labels.
- JSON `null`: use an explicit choice or regeneration request from the direct reply. Otherwise keep
  waiting. A direct reply needs no stored feedback.

For a pending regeneration, consume and clear only the current request after retaining its full
feedback, original briefs and original labels:

```bash
bun "${PARAX_ROOT}/bin/parax-design.ts" feedback clear-pending "$_DESIGN_DIR" "$BOARD_ID" || exit $?
```

A direct regeneration reply has no pending request to clear. Merge confirmed feedback into each complete brief,
retain the same source analysis, regenerate at the same retained target paths with this entry's
generation rule above, and inspect again. Update `_DESIGN_IMAGES` only from the resulting retained list.
Without a Board, show the regenerated images in chat and collect the next decision there.
Only with a published Board, render without a new publication and reload the same Board:

```bash
_DESIGN_BOARD=$(bun -e 'import {join} from "node:path"; console.log(join(process.argv[1], "design-board.html"))' "$_DESIGN_DIR") || exit $?
bun "${PARAX_ROOT}/bin/parax-design.ts" compare \
  --images "$_DESIGN_IMAGES" --output "$_DESIGN_BOARD" || exit $?
bun "${PARAX_ROOT}/bin/parax-design.ts" board reload \
  "$_DESIGN_DIR" "$BOARD_ID" || exit $?
```

On `{"reloaded":true}`, wait for feedback at the same URL. If the reload is refused or unconfirmed, stop; do not replay it.
If the page did not acknowledge feedback, the user can copy it into the chat. Keep an acknowledged
final choice. Expiry or reader failure stops this Board loop.

### Confirm and Save Approval

When the caller supplies an existing approval as input, read it with `bun "${PARAX_ROOT}/bin/parax-design.ts" approval read "$_DESIGN_DIR"`
and use the returned label to locate the selected PNG. Reading that choice does
not create a new approval or update Taste.

For submitted feedback, a direct final choice after reader null, or server-start-failure chat feedback,
show the actual summary with `Preferred`, `Ratings`, `Comments`, and `Direction`. Preserve missing
ratings or comments as not supplied. Use AskUserQuestion to confirm before saving. Confirm the exact
retained label and its PNG; no wait or summary is itself a design finding or counted design decision.

Reserve a managed semantic input:

```bash
PLAN_TMP_DIR="${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"
mkdir -p "$PLAN_TMP_DIR" || exit $?
DESIGN_APPROVAL_INPUT=$(bun -e '
import {writeFileSync} from "node:fs";
import {join} from "node:path";
const path = join(process.argv[1], "design-approval." + crypto.randomUUID() + ".json");
writeFileSync(path, "", {flag: "wx", mode: 0o600});
console.log(path);' "$PLAN_TMP_DIR") || exit $?
printf 'DESIGN_APPROVAL_INPUT=%s\n' "$DESIGN_APPROVAL_INPUT"
```

Use the host's file editor at that exact path with only these three fields:

```json
{"approved_variant":"<retained A–H label>","feedback":"<confirmed feedback>","screen":"<screen>"}
```

Save the approval and use the object returned by the writer:

```bash
DESIGN_APPROVAL=$(bun "${PARAX_ROOT}/bin/parax-design.ts" approval write "$_DESIGN_DIR" "$DESIGN_APPROVAL_INPUT") || exit $?
printf '%s\n' "$DESIGN_APPROVAL"
```

The writer returns the saved five-field object (`approved_variant`, `feedback`, `date`, `screen`, and `branch`).
Check that it matches the confirmed label, feedback, and screen, and locate `variant-<approved_variant>.png`
in `$_DESIGN_DIR`. Only then remove `DESIGN_APPROVAL_INPUT`.

Return the strict approval, exact selected PNG, confirmed direction and still-valid constraints to
the entry. If required approval fails, report the error and keep the images; do not hand off an
unverified approval.

## Confirmed Image Values

Read the exact selected PNG after approval. Combine observable values with confirmed choices, feedback,
proposal reasons and product context. When pixels do not establish exact fonts, colors or spacing, use
confirmed values or mark suggestions as defaults for the final document decision. Taste stays read-only.

## HTML Preview

For font comparison or an unavailable image backend, write one self-contained, responsive HTML file at
`${TMPDIR:-/tmp}/design-consultation-preview-$(date +%s).html`. Use the confirmed product name as the
main heading. Load the proposed fonts via Google Fonts or Bunny Fonts `<link>` elements; show headings,
body, button labels and data rows with product-specific text, side by side for competing fonts. Apply
the proposed palette throughout. Show named hex swatches, text/background contrast, primary, secondary
and ghost buttons, cards, form inputs and success, warning, error and information states. Lay out 2–3
realistic pages for this product using its content, grid, spacing and radii. Use CSS variables and a
button for light/dark mode. Avoid the visual patterns above. Open in the default browser; if opening
fails, give the exact file path. Font comparison returns to the font choice. As the image fallback,
proceed with confirmed text values to the complete document. Neither path creates an image approval or Taste.

## Final Document and Publication

Set `project` to the confirmed product name. Describe its purpose, users, domain, peers and interface
type. Explain the aesthetic, decoration, intended feel, deliberate differences and actual references.
Specify named fonts and reasons for headings, body, labels, data/tables (`tabular-nums`) and code;
give the CDN URL or self-hosted strategy and a numeric px/rem type scale. Give primary, secondary and
warm/cool neutral hex values and uses, success/warning/error/info colors, and dark-mode surface and
saturation changes. Give a base spacing unit, density and numeric scale; layout approach, breakpoints
and columns, maximum width and hierarchical radius values; purpose and enter/exit/move easing and
micro/short/medium/long durations in ms, plus reduced motion. Preserve existing valid constraints and
Decisions Log rows, recording this confirmed decision and rationale. Separate suggested defaults from
verified or user-chosen values. Check the concrete content on the visual, HTML and text paths.

Use only the valid image approval adopted by the **final** proposal. A restart abandons the previous
proposal's approval and extracted values. Return to Complete Proposal, keep applicable decisions,
use the same day's directory and approve any new image direction. Text and HTML paths use text
confirmation and leave the original Plan direction unchanged, including `null`.

For **root output**, review the project-root CLAUDE.md before the final decision. Show the exact
proposed reminder edit (including any conflict) alongside the complete root preview. Preserve unrelated
content and still-valid constraints in any existing Design System section. Include these lines verbatim
without duplicating existing instructions:

```markdown
## Design System
Always read DESIGN.md before making any visual or UI decisions.
All font choices, colors, spacing, and aesthetic direction are defined there.
Do not deviate without explicit user approval.
In QA mode, flag any code that doesn't match DESIGN.md.
```

With either target present the complete preview and defaults as directed below. Offer publication, a
focused change followed by redisplay of the whole document, or starting over. Declining writes nothing.
One final confirmation covers the root document and shown reminder together. With Plan output do not
propose or write either root file. Follow the writer below only after confirmation and when permitted:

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
Use typography, color and spacing taken from an image only when the final proposal adopts that approved image and the values are verified or user-confirmed. Label estimates as suggested defaults; honor explicit final choices.
Use other available design context for relevant constraints.
Stage one temporary JSON object with exactly these fields:
`project`, `product_context`, `aesthetic_direction`, `typography`, `color`, `spacing`,
`layout`, `motion`, and `decision`. The nested `decision` object requires exactly `date`, `decision`,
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
(if present) and this round's decision. Show the new image direction only if the final proposal adopts that approval;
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

For confirmed text-only or HTML fallback output, replace the approval-directory variable with
`DESIGN_SYSTEM_TEXT_APPROVED=true`. The writer returns `changed` and `approvalMode`.
Use that write receipt, then independently check the delivered document against the confirmed preview:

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

Only when the final proposal adopts a valid image approval, stage nonempty semantic text at the managed
`DESIGN_DIRECTION_INPUT`: exact approved directory and PNG, confirmed feedback, specific
typography/color/spacing values, and still-valid direction constraints. Omit the outer Plan heading.
Run this step only for that image approval:

```bash
bun "${PARAX_ROOT}/bin/parax-plan.ts" replace-design-direction "$PLAN_TEMP" "$DESIGN_DIRECTION_INPUT" || exit $?
```

The text-only and HTML fallback paths preserve the existing image-direction node and create no new visual approval.
After all applicable writes, read the draft once:

```bash
bun "${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$PLAN_TEMP" || exit $?
```

Compare `proposedDesign` with the complete confirmed proposal and its ordered history. Compare
`approvedDesignDirection` with the confirmed direction or the original Plan value (including `null`)
on the text-only and HTML fallback paths. Publish only after both match:

```bash
bun "${PARAX_ROOT}/bin/parax-plan.ts" publish-revision "$PLAN_FILE" "$PLAN_TEMP" || exit $?
bun "${PARAX_ROOT}/bin/parax-plan.ts" read-published "$PLAN_FILE" || exit $?
```

Verify the published path and both nodes against the confirmed result, then clear consumed temporary inputs.
Plan output leaves root DESIGN.md unchanged. On failure, report the error and retain completed steps.
If the proposal succeeded and the image direction is unfinished, finish only the direction.
If a node write is unconfirmed, read the draft; if publication is unconfirmed, read the selected published Plan.
If only a read is unfinished, finish that read; do not repeat a write automatically.

After verified root publication, use the file tools to write the agreed reminder to CLAUDE.md (create
if missing), then Read the whole file to verify the lines and preservation of other content. If that
write or read fails, report the actual error and unfinished step; keep the verified DESIGN.md.

When the host restricts a required write, keep the exact target, confirmed content and first pending
action. Complete independent work without blocking exit. After actual exit with write permission,
resume that action using the original writer; pending is not published. If a write outcome is unclear,
read its exact target before retrying. If only readback remains, read only; a pending reminder never
requires republishing DESIGN.md. Do not resume cancelled or declined writes. Return to the main
entry for Learning and handoff with the actual status of each target.
