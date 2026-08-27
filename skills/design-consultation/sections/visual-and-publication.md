<!-- AUTO-GENERATED from design-consultation/sections/visual-and-publication.md.tmpl — do not edit directly -->
## Optional visual comparison and publication

If visual comparison is accepted, define two or three materially distinct directions. Each brief must
name the same product scope, exact screen set, hierarchy, typography, palette, spacing/density,
layout, key states, accessibility constraints, and what differs from the other directions. Confirm
the briefs before any paid image generation.

Create one `consultation` run through the shared runtime. Generate and import variants sequentially,
inspect every returned image, publish the comparison board, and wait for submitted feedback. A
regenerate or remix response advances the same run revision. It does not create a new run or imply
approval.

Before `run approve`, summarize the exact preferred variant and ask the user to confirm every taste
value that will be recorded. Supply all four dimensions. Keep rejected arrays empty unless the user
explicitly rejected those exact values. Approval fails before `approved.json` when evidence is missing
or malformed.

Use the approved direction to finish the staged Design System. In configured-artifact mode, write only
through `parax-design.ts system write` using the approved consultation run directory. In Plan mode,
write the complete staged proposal and confirmed direction only through `parax-plan-artifact.ts`; do
not materialize the configured `DESIGN.md` artifact.

After publication, re-read the production artifact, compare it byte-for-byte with the staged content,
and report its exact path and source run. Do not write a TODO, application source file, or follow-on
prototype.
