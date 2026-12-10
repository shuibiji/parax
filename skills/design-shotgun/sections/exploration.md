<!-- AUTO-GENERATED from design-shotgun/sections/exploration.md.tmpl — do not edit directly -->
## Existing Design Inputs

Discover `approved.json` at two-level depth under `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG/designs/`
in canonical `<screen-name>-<YYYYMMDD>` directories. In reverse path order, take at most five candidates
for entry (`LIMIT=5`); use the same block with `LIMIT=10` for Taste. A missing root gives no candidates.

```bash
DESIGNS="${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG/designs"
bun -e '
  const fs = require("node:fs"), path = require("node:path");
  const [root, limit] = process.argv.slice(1);
  if (!/^[1-9][0-9]*$/.test(limit)) {
    throw new Error("LIMIT must be a positive integer");
  }
  let dirs;
  try {
    dirs = fs.readdirSync(root, {withFileTypes:true});
  } catch (e) {
    if (e.code === "ENOENT") {
      process.exit(0);
    }
    throw e;
  }
  const paths = [];
  for (const dir of dirs) {
    if (!dir.isDirectory() || !/^[a-z0-9]+(-[a-z0-9]+)*-[0-9]{8}$/.test(dir.name)) {
      continue;
    }
    const folder = path.join(root, dir.name);
    if (fs.readdirSync(folder).includes("approved.json")) {
      paths.push(folder);
    }
  }
  for (const folder of paths.sort().reverse().slice(0, Number(limit))) {
    console.log(folder);
  }
' "$DESIGNS" "${LIMIT:-5}" || exit $?
```

Pass each printed directory to the approval reader before displaying the candidate:

```bash
bun "${PARAX_ROOT}/bin/parax-design.ts" approval read "<exact-design-dir>" || exit $?
```

Show its date, screen, approved_variant and feedback summary. Missing root or no records means an
empty list. On discovery failure report the error and discard partial paths; on individual read failure
report the exact path and error, skip that candidate and keep the others. Use the user's already-chosen
input, or offer new exploration, improvement of an exact source image/page, and Revisit of a directory.

## Revisit

Use the selected directory's current disk PNGs, even without `approved.json`. List its actual
`variant-<LABEL>.png` files, Read and check the images, and show original labels and exact paths.
Stop at the selected input on a directory or image read error. Confirm the nonempty comparison list,
then go directly to the Board with the original directory. Skip concepts, new generation and spend
confirmation. These are current files, possibly from different same-day writes; this reuse records
no approval or Taste. If regeneration is requested later, first confirm the reference purpose and
complete briefs, then follow new exploration or source improvement and reload the same Board.

## Exact Input and Context

For new exploration or source improvement, reuse a complete context and design brief supplied by the
caller or user. Skip collection; only read explicitly supplied additional unread inputs by their own
rules, including any selected Plan image below, then continue to Taste. Keep earlier confirmations.

When context is missing, inspect relevant screens and components and consume the root design system:

## Design System Artifact Policy

Read the root design system when the current step calls for it, including for visual briefs, UI planning or implementation, visual QA, and frontend design checks. Skip this read in code review for changes with no visual impact unless the step explicitly requires it.

```bash
bun "${PARAX_ROOT}/bin/parax-design.ts" system check
```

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

This workflow is a consumer. Do not create or overwrite root `DESIGN.md`.
For a visual brief, follow the root system's style constraints. If it is missing, explore different
directions within the user's constraints and those of any selected Plan.
For a frontend design check, judge changes against the root system. Do not flag a pattern it endorses
as a design deviation. If the root system is missing, review the changes against general design principles.

For an exact Plan background path, use `parax-plan.ts read-published "<exact-path>"` directly without
a search. Otherwise, when collecting context, enumerate the current project's top-level formal Plans
named `{user}--{branch}-plan-{YYYYMMDD}-{HHMMSS}.md` under `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG/`.
Strictly read each canonical candidate:

```bash
bun "${PARAX_ROOT}/bin/parax-plan.ts" read-published "<exact-background-path>" || exit $?
```

Use only relevant requirements, `proposedDesign` and `approvedDesignDirection` from each complete
snapshot. Filenames, branches and times do not establish relevance. Missing candidates, unrelated
Plans or declined backgrounds leave exploration independent. Report discovery errors and discard
partial paths. Report each read error and skip just that background; do not substitute a new Plan
for a failed explicit path. Clarify conflicting requirements in the existing context question.
Background never designates a writeback target.

For a user-selected `approvedMockups` row in an existing snapshot, even with a complete caller brief,
Read the exact `path` PNG if unread this run. Apply that image, its `direction` and `notes` to the
relevant brief. On read failure report the actual error and stop only the work that needs that image.

Prefill who uses the screen, the task, current implementation, entry and exit flow, and empty,
loading, error and long-content states. In the same question ask for missing context and count
(1–8 variants, default 3). Limit context clarification to two rounds, then state remaining assumptions.
For source improvement establish the exact URL or image path now; analyze the image after brief confirmation.

## Taste and Direction Concepts

```bash
bun "${PARAX_ROOT}/bin/parax-design.ts" taste show || exit $?
```

Consume returned likes and dislikes with their confidence and counts. In the same discovery scope
and order as entry, use at most ten prior approvals as preference background. Reuse this run's strict
results for overlapping candidates; read only unprocessed records. No records is normal. Report any
Taste, discovery or individual read error and skip just the affected optional data. Current constraints
and choices stand.

Use a descriptive kebab-case screen name and the local date for the generation directory:

```bash
_DESIGN_DIR="${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG/designs/<screen-name>-$(date +%Y%m%d)"
mkdir -p "$_DESIGN_DIR" || exit $?
printf 'DESIGN_DIR: %s\n' "$_DESIGN_DIR"
```

Apply the entry UX rules to the task, hierarchy, states and flow. Describe each concept's name, main
layout and distinctive treatment. Respect the design system, applicable Plan constraints, existing
layout for improvements, and explicit departures. Vary font families, palettes and layouts where
unfixed; if swapping headlines leaves two concepts indistinguishable, rework the weaker one.
Each complete brief includes screen, task, real content and primary action, layout, responsive behavior,
typography, semantic colors, interaction states, accessibility, motion, fixed constraints and differences.
Confirm the full briefs, original A–H labels, exact `variant-<LABEL>.png` targets, count and generation
spend. Offer changes (at most two concept revision rounds), additions or removals. Update the full list
and confirm changes. A round limit never authorizes spending. Reuse any applicable prior confirmation.

## Source-image Improvement

After concept, brief, count and spend confirmation and before generation, use the retained browser
status for a running-page source. If available, navigate and check the snapshot for the correct page and state:

```bash
bun "${PARAX_ROOT}/bin/parax-browser.ts" goto "<exact-page-url>" || exit $?
bun "${PARAX_ROOT}/bin/parax-browser.ts" snapshot || exit $?
```

The managed screenshot path is `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG/browser/design-current.png`.
After checking the page, capture and copy:

```bash
bun "${PARAX_ROOT}/bin/parax-browser.ts" screenshot "<exact-browser-input-png>" || exit $?
cp -- "<exact-browser-input-png>" "$_DESIGN_DIR/current.png" || exit $?
```

Read `$_DESIGN_DIR/current.png` and check the actual pixels. A failed capture or copy does not supply
a new screenshot. For a user-supplied image, Read its exact selected path. If it overlaps a variant
target, first preserve it as `current.png` before generation and Read that copy.

Analyze the actual layout, visible content, hierarchy, colors, font characteristics, spacing and
alignment. Treat uncertain names and measurements as observations. Add the analysis itself, exact
source path, preserved elements and requested changes to every confirmed brief. Reconfirm changed
briefs if the analysis changes a confirmed decision. Keep this same source analysis across regeneration;
only an explicit source change triggers fresh reading, analysis and brief confirmation.

On unavailable browser, unreachable/login-blocked page, failed screenshot/copy/read or incomplete
analysis, report the actual error and keep the confirmed context and briefs. Stop at the source input:
let the user supply a readable image, switch to new exploration and generate images from the confirmed text briefs
without source analysis, or skip image generation and keep the text briefs. The text-only choice skips the Board
and image approval. The user may also stop. `current.png` and the browser screenshot stay outside the Board, ratings, approval and Plan.
