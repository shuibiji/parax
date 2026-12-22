<!-- AUTO-GENERATED from design-html/sections/source-and-generation.md.tmpl — do not edit directly -->
## Source analysis and output choice

Adding a reference image to a Plan-driven task keeps the selected Plan and its requirements. When the
user explicitly replaces the primary source, analyze the new source and redo the affected work;
leave the previous approval and receipts with the old draft. Otherwise reuse this draft's exact
sources, screen, directory, staged page, preview, choices and receipts.

Use the HTML Prototype Policy readers. For a selected Plan use the same complete `PLAN_SNAPSHOT`:
extract this page's requirements and normal flows from the body, and applicable error and recovery
constraints from `engFailureModes`. Tasks alone do not describe the page. Apply `proposedDesign`
as a proposal and `approvedDesignDirection` as the agreed direction. For the applicable final
`approvedMockups` row, keep `path` as the original key. In Bun call `mockupPaths(stateRoot, slug, [row.path])`
from `${PARAX_ROOT}/lib/artifacts/plan-artifact.ts` with the current state root and project slug. Read the PNG
at the returned local path, never the asset ID, and use the row's direction and notes. If resolution or reading
fails or the pixels conflict with the record, explain the discrepancy, drop that visual reference
and continue with the valid Plan text. Do not substitute the directory's current approval or edit the Plan.

Look up a direction only for a selected formal Plan:
- With a direction ID, run `bun "${PARAX_ROOT}/bin/parax-plan-direction.ts" read "<id>"` directly.
- Without one, run `bun "${PARAX_ROOT}/bin/parax-plan-direction.ts" latest`. For `PLAN_DIRECTION=<id>`,
  run `bun "${PARAX_ROOT}/bin/parax-plan-direction.ts" read "<id>"` with that ID. Skip `PLAN_DIRECTION=none`.

Report a read or lookup error and continue work independent of that direction.
Skip an unrelated direction without asking. Apply relevant Vision, Accepted Scope and reasons;
Deferred and Skipped are outside scope, Reviewer Concerns are risks. For conflicting sources actually
being combined, use the user's existing decision; ask with paths and intended uses only if unresolved.

Show the actual mode, screen and sources, including any applicable direction. For Freeform reuse the
answers already given; ask once about any missing purpose, audience, visual feel, content structure
or favorite reference sites. For Evolve start with the full source and retain user edits. Describe
the page's audience, flow, content and constraints. Use the full root DESIGN.md returned by system
check for font families, brand colors and spacing unless the user confirmed a deviation for this task.
Keep readable copy from the selected PNG and agreed text from the Plan or other source; fill gaps
from the description and apply requested changes.

Show an implementation summary with hex colors, font families and weights, spacing scale, components
and layout. Choose the Pretext tier, give the reason and name the actual APIs. Then use the policy's
format and language rules; read the relevant components, assets and package metadata. For vanilla,
load fonts with `<link>`, use CSS variables and semantic HTML5 landmarks, and preserve heading order,
ARIA labels and focus-visible styles. Check the page's action, applicable states, navigation, text
reflow and all four widths. Plan Mode can defer a project dependency change; keep its approved input
and exact target pending until writes are permitted.

Follow an existing DESIGN.md and explicit user direction rather than replacing either with a
standard template. Keep the page's identity, visual anchor, scannable headings and one purpose
per section. Cards need useful grouping or interaction; motion must support hierarchy or atmosphere,
and the design should still work without decorative shadows. For marketing pages, keep a clear
first-screen action and purposeful imagery; for app UI, favor readable density and task-focused copy.
Check these sixteen template-like patterns: purple/indigo gradients, three-column icon/title/description grids,
colored icon circles, all-centered layouts, identical large radii, decorative blobs/circles/waves,
decorative emoji, colored left borders on cards, vague hero copy, repetitive section rhythms,
unchosen generic system fonts, stock-photo placeholders, generic calls to action, generic testimonials,
left-text/right-image heroes and default rounded shadow cards.
Do not introduce these by default or remove a user's deliberate choice.
