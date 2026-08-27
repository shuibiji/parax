<!-- AUTO-GENERATED from ship/sections/todos.md.tmpl — do not edit directly -->
## Step 14: Maintain the shared backlog before commit

Run this after `NEW_VERSION` is final and after the release diff is known, but before Step 15 commits any release files:

Run:

```bash
bun ${PARAX_ROOT}/bin/parax-todos.ts check
```

The command returns JSON with `status` and the resolved `target` path. Read that exact target only when the status is `canonical`. Open work is in component sections before `## Completed`; completed entries are history, not current work.

If the file is missing, ask Create or Skip. Skip writes nothing. After Create, write a separate staged file containing only `# TODOS` and `## Completed`, then run `parax-todos.ts replace --staged "$STAGED_TODOS"`; report the returned result. If the file is `invalid`, stop and report the exact validation errors. If it is `disorganized`, use this replacement gate in order:

1. Ask for a first confirmation to prepare a reorganization. A decline leaves the original byte-for-byte unchanged.
2. Write a separate staged canonical file that preserves every item and prose block. Do not modify the target.
3. Show the exact old-to-staged diff.
4. Ask for a second confirmation for that concrete replacement. A decline leaves the original byte-for-byte unchanged.
5. Only after the second confirmation, run:

```bash
bun ${PARAX_ROOT}/bin/parax-todos.ts replace --staged "$STAGED_TODOS"
```

A staging, diff, validation, or command failure also leaves the original byte-for-byte unchanged.

For a canonical file, compare each open item with the real shipped diff, exact release scope, and pending-ship annotation. Complete only a precisely identified item whose whole `What` is satisfied. Uncertain items stay open. For each proven item, write `id`, the npm-compatible `X.Y.Z` release version, and UTC `YYYY-MM-DD` to a temporary JSON input, then run:

```bash
bun ${PARAX_ROOT}/bin/parax-todos.ts complete < "$TODO_INPUT"
```

The command is identity-based, so a completed-item rerun is a no-op. Finish with `parax-todos.ts stats` and include completed IDs plus remaining priority counts in the release summary.
