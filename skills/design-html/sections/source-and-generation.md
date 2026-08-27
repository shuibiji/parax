<!-- AUTO-GENERATED from design-html/sections/source-and-generation.md.tmpl — do not edit directly -->
## Exact source and generation constraints

Freeze one source descriptor and one run ID before writing the page. Validate approved-run and
prototype candidates through their production readers. For an exact Plan source, read the complete
Plan and its Approved Mockups, Proposed DESIGN.md, and Approved Design Direction through
`parax-plan-artifact.ts`. A missing Plan is valid for every other source type.

Run `parax-design.ts system check` and read its exact returned `target` when the status is `canonical`.
Resolve any configured-system/Plan conflict explicitly. Read existing components, assets, frontend
package metadata, and product content that affect this one page. Do not infer permission to edit them.

Ask the output choice only after framework detection:

- standalone HTML: portable one-file artifact with inline Pretext;
- framework component: `tsx`, `svelte`, or `vue` matching the repository, with an exact dependency
  declaration consumed later by Implement.

State that framework mode does not install packages or edit the business project in this workflow.

Define acceptance checks before generation: exact page job, primary interaction, required states,
content hierarchy, keyboard path, accessible names, four target widths, and source constraints. For
evolve, list what is preserved and what the new run intentionally changes.
