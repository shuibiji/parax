<!-- AUTO-GENERATED from design-consultation/sections/intake-and-system.md.tmpl — do not edit directly -->
## Product intake and system evidence

Read the repository's product description, user-facing routes, existing screens/components, style and
theme configuration, assets, frontend package metadata, accessibility conventions, and tests. Use
codegraph before broad file reads. For Plan mode, read the complete frozen Plan and its Design sections
through the production Plan artifact commands.

Run `parax-design.ts system check`. Its JSON includes the resolved `target`; read that exact file only
when the status is `canonical`. If the configured system and Plan proposals both exist, resolve them
through the shared conflict policy before drafting. Never merge conflicting values by accident.

Read the programmatically decayed taste view:

```bash
bun ${PARAX_ROOT}/bin/parax-design.ts taste show
```

Treat taste as evidence with provenance. Inspect approved and rejected signals, effective confidence,
last source run, and conflicts. Do not raw-read or rank stored confidence from `taste-profile.json`.

Build an evidence table for:

- product, audience, job, and success state;
- existing visual language and constraints;
- typography hierarchy, usage, and font-loading limits;
- color semantics, state mapping, contrast, and dark mode;
- spacing scale, density, grid, breakpoints, and maximum content width;
- motion purpose, duration, easing, and reduced-motion behavior;
- unresolved preference decisions and their source evidence.

Do not turn a repository accident into a deliberate design rule. Mark weak evidence and ask when it
changes what will be published.
