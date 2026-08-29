<!-- AUTO-GENERATED from ship/sections/todos.md.tmpl — do not edit directly -->
## Step 14: Maintain the shared backlog before commit

Run this after `NEW_VERSION` is final and after the release diff is known, but before Step 15 commits any release files:

Run:

```bash
bun ${PARAX_ROOT}/bin/parax-todos.ts check
```

Treat exit `0` as the only canonical state and consume the returned `content`, `open`, and `completed` fields. Do not read the returned `target` or root `TODOS.md` directly. Exit `3` with `status: "missing"` is the fixed optional no-data state. Any other exit, malformed JSON, or existing malformed file stops this TODO flow; never treat it as missing or continue from partial content. Completed records are history, not current work.

If `check` returns the fixed missing state, ask Create or Skip. Skip writes nothing. After an explicit Create decision, run `bun ${PARAX_ROOT}/bin/parax-todos.ts init`. TypeScript creates the exact empty formal structure; do not stage or write formal Markdown. If `check` reports any malformed existing candidate, stop with the exact validation error. There is no reorganization or whole-file replacement path.

For a canonical file, compare each returned `open` record with the real shipped diff, exact release scope, and its pending-ship annotation. Complete only an exact item whose whole `what` is satisfied and whose `fixed` field is present. Uncertain items stay open. For each proven item, use the Write tool to create one temporary semantic JSON input containing `id`, the exact `X.Y.Z` release version, and UTC `YYYY-MM-DD` date in the documented order. Then run:

```bash
bun ${PARAX_ROOT}/bin/parax-todos.ts complete "$TODO_INPUT"
```

An exact completed retry is a no-op. A different version or date for the same completed ID is a conflict and stops. Finish with `bun ${PARAX_ROOT}/bin/parax-todos.ts stats` and include completed IDs plus remaining priority counts in the release summary.
