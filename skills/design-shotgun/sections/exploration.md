<!-- AUTO-GENERATED from design-shotgun/sections/exploration.md.tmpl — do not edit directly -->
## Exact input and direction exploration

Accept an exact approved run, image, prototype, or description. When discovery is needed, run
`parax-design.ts run list` and show every validated candidate. Ask the user to select one; never use
mtime or infer the newest. If a Plan is offered as context, read only that exact Plan and keep its
basename as optional writeback context. The shotgun run itself remains standalone.

Run `parax-design.ts system check` and read its exact returned `target` when the status is `canonical`.
Then read the programmatically decayed taste view:

```bash
bun ${PARAX_ROOT}/bin/parax-design.ts taste show
```

Taste evidence can guide which dimensions are worth varying, but it must not collapse all directions
into the current preference. Surface strong approved/rejected conflicts. Keep explicit product,
accessibility, platform, and brand constraints fixed across directions.

Probe existing screens, components, tokens, assets, and interaction conventions. For every direction,
write a complete image brief with:

- exact screen and product job;
- information hierarchy and primary action;
- layout structure and responsive behavior;
- typography hierarchy, usage, and density;
- palette and semantic states;
- key interaction, loading, empty, error, and validation states;
- accessibility and motion constraints;
- the deliberate difference from every other direction.

Do not use generic style labels as the whole brief. A direction must be buildable and comparable.
