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
explicitly rejected those exact values. The approval command stops before publishing `approved.json`
when evidence is missing or malformed.

Use the approved direction to finish the staged semantic JSON. In root-artifact mode, render the
candidate through `parax-design.ts system render`, then write only through `parax-design.ts system
write` using the approved consultation run directory. In Plan mode, pass the semantic JSON and
confirmed direction only through the typed `parax-plan.ts` commands; do not
materialize root `DESIGN.md`.

After publication, use `parax-design.ts system check` for root mode or `read-published` for Plan
mode. Compare the returned validated content with the approved rendered preview; in root mode also
compare the returned digest. Then
report the exact path and source run. Do not raw-read the formal artifact, write a TODO, edit
application source, or start a follow-on prototype.
