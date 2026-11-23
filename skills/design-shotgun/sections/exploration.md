<!-- AUTO-GENERATED from design-shotgun/sections/exploration.md.tmpl — do not edit directly -->
## Exact Input and Context

Distinguish new exploration, improvement of an exact source image or running page, and Revisit of an
existing directory. Prefill five context items from the user's request and repository evidence:
who uses the screen, the task to complete, the current implementation, the flow into and out of the
screen, and empty/loading/error/long-content boundary states. Use the available repository search tools for discovery,
then inspect relevant screens, components, tokens, assets, and interactions. Ask for missing context
in at most two rounds; state remaining assumptions explicitly. Exact input, variant count, and spend
confirmation are still required before generation.

## Design System Artifact Policy

Use this section before drafting visual briefs or when a code review reaches a frontend design check. For code with no visual impact, skip this section.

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

When the user explicitly selects a Plan, run:

```bash
bun ${PARAX_ROOT}/bin/parax-plan.ts read-published "$PLAN_FILE" || exit $?
```

Retain the complete result as `PLAN_SNAPSHOT` and its exact `planPath` as `PLAN_FILE`. Consume its
requirement, scope, constraints, and design fields. A Plan used as input does not authorize writeback.
Follow the existing system by default; put any user-confirmed departure into every affected brief.

### Existing Design Inputs

Discover `approved.json` paths at two-level depth under
`${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG/designs/`, in canonical
`<screen-name>-<YYYYMMDD>` or `design-system-<YYYYMMDD>` directories. Show candidates in
reverse path order, at most five; the ordering is not proof of approval time. For each candidate:

```bash
bun ${PARAX_ROOT}/bin/parax-design.ts approval read "<exact-design-dir>" || exit $?
```

Display all five returned fields: date, screen, approved_variant, feedback, and branch. Let the user
select an exact directory or new exploration. A missing design root or no approval paths means no
candidates; discovery failure or a malformed/unreadable candidate stops at that exact path. Do not
select by mtime or skip broken candidates.

For a selected directory, strictly read its approval, then Read its actual
`variant-<approved_variant>.png`. Merge the confirmed feedback and observable design information into
the brief. Missing selected approval or PNG stops this directory input.

For a selected `PLAN_SNAPSHOT.approvedMockups` entry, consume its exact path, direction, and notes,
then Read that exact PNG and use the image with those constraints in the brief. An unreadable
selected PNG stops that input. Reuse as reference does not create a new approval or update Taste.

Before concepts, read the current preference view:

```bash
bun ${PARAX_ROOT}/bin/parax-design.ts taste show || exit $?
```

Consume approved/rejected fonts, colors, layouts, and aesthetics with the returned confidence and
counts. The reader applies decay and selects the top three per bucket without writing. Missing data
is empty; malformed data stops. Preferences inform distinct alternatives, not approval for this round.
Surface conflicts and let the user choose rather than treating the larger count as authority.

### User Behavior Rules

- Make the interface self-evident. Needing an explanation is evidence of a design gap.
- Users scan rather than read: headings, grouping, and emphasis must carry the meaning.
- Users pick the first plausible option: make the correct action easiest to find.
- Users reuse the first method that worked instead of learning the whole system: make every step clear.
- Guidance must be brief, timely, and at the point of action. Long instructions will not be read.
- Thinking matters more than click count: several obvious steps beat one ambiguous choice.
- Remove half the words when that improves clarity, then repeat. Remove welcome copy and promotional
  filler rather than using instructions to compensate for a confusing interaction.
- Use familiar logo, navigation, search, and clickable affordances. Every region should explain its
  purpose within two seconds. Controls must be discoverable without hover.
- Reduce competing emphasis, reorganize related content, and delete clutter. Clarity beats consistency
  when the two conflict.
- Keep navigation visible, mark the current section, and use breadcrumbs for deep pages. Users should
  be able to identify the application, current page, and major sections from the navigation alone.
  Show the options at this level, the user's location, and where to search.
- Hidden prices or limits, punitive formatting requirements, irrelevant questions, forced tours, and
  careless presentation damage trust. Make the task obvious, disclose limits, save steps, explain
  errors, and provide recovery to restore it.
- On mobile, keep actions discoverable and touch targets at least 44px. Put urgent actions within
  easy reach and give less frequent tasks a clear path.

## Source-image Improvement

Choose a recognizable kebab-case screen name for new generation and retain its exact directory:

```bash
_DESIGN_DIR="${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG/designs/<screen-name>-$(date +%Y%m%d)"
mkdir -p "$_DESIGN_DIR"
printf 'DESIGN_DIR: %s\n' "$_DESIGN_DIR"
```

For an exact running-page input, check once before accessing it:

```bash
bun ${PARAX_ROOT}/bin/parax-browser.ts status
```

Consume `available` and `reason`. If available, open the exact URL and use the snapshot to confirm
the intended page and state before capturing it:

```bash
bun ${PARAX_ROOT}/bin/parax-browser.ts goto "<exact-page-url>" || exit $?
bun ${PARAX_ROOT}/bin/parax-browser.ts snapshot || exit $?
```

The browser input path is
`${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG/browser/design-current.png`. After confirming the
snapshot, capture and copy using those exact paths:

```bash
bun ${PARAX_ROOT}/bin/parax-browser.ts screenshot "<exact-browser-input-png>" || exit $?
cp -- "<exact-browser-input-png>" "$_DESIGN_DIR/current.png" || exit $?
```

Read `$_DESIGN_DIR/current.png` and verify that the image actually depicts the requested page. A failed
capture or copy cannot be replaced by an older same-name file. For a directly supplied image, Read
its exact selected path. If that path overlaps a variant output, copy it to `current.png` first and
Read the copy so the original input stays separate from generated images.

Analyze the actual layout, visible text, hierarchy, colors, font characteristics, spacing, alignment,
retained elements, and requested changes. Mark uncertain exact font names and values as observations
or questions. Each full brief must include the source analysis, exact source path, retained elements, and confirmed changes;
a path by itself is not image analysis. Keep the existing layout structure unless the user explicitly
changes it. All variants and regeneration use this same source analysis. Only a user-requested new
source triggers fresh capture/read, analysis, and brief confirmation.

On unavailable browser, unreachable/login-blocked page, failed screenshot/copy/read, or incomplete
analysis, report the actual failure and stop at the source-image step. The user may provide a readable
image, explicitly choose text-based exploration, or stop. The two-round context limit does not make
missing images complete. `current.png` and browser screenshots stay outside the Board, ratings,
approval, and Approved Mockups.

## Revisit

Use the selected directory's current disk PNGs. List its actual `variant-<LABEL>.png` files, Read and
check each candidate, and show original labels with exact paths. Ask the user to confirm a nonempty
list for comparison. Revisit initially generates nothing and proceeds with that list to the shared
Board. Same-day files can come from different writes; do not claim the old complete image set was
restored. On same-run continuation, keep the already confirmed list instead of discovering it again.
If regeneration is later requested, first confirm these images' reference purpose and complete briefs,
then follow new generation or source-image improvement with the same Board and retained labels.

## Direction Concepts

For new generation use 1–8 variants, default 3. Reject zero, negative, fractional, or above-eight counts
and wait for a valid count rather than clamping. Give each concept a name, concrete main layout, and
specific difference in typography, palette, density, hierarchy, or interaction emphasis. Keep the task,
required content, and constraints constant so the alternatives are comparable.

Each full brief includes screen, task, real content and primary action, layout, responsive behavior,
typography, semantic colors, interaction states, accessibility, motion, fixed constraints, and that
concept's deliberate difference. Include actual source-image analysis when applicable. Assign distinct
A–H labels and exact `$_DESIGN_DIR/variant-<LABEL>.png` targets. Confirm the complete briefs, original
labels, count, and paid generation spend together. If the user changes concepts or count, update and
confirm the list before generation. Previously confirmed decisions do not need another question.
