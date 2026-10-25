<!-- AUTO-GENERATED from ship/sections/todos.md.tmpl — do not edit directly -->
## Step 14: Maintain the shared backlog before commit

Run this after `NEW_VERSION` is final and after the release diff is known, but before Step 15 commits any release files:

Run:

```bash
bun ${PARAX_ROOT}/bin/parax-todos.ts check
```

Treat exit `0` as the only canonical state and consume the returned `content`, `open`, and `completed` fields. Do not read the returned `target` or root `TODOS.md` directly. Exit `3` with `status: "missing"` is the fixed optional no-data state. Any other exit, malformed JSON, or an existing malformed file stops this TODO flow (only Ship offers to reorganize a malformed existing file); never treat it as missing or continue from partial content. Completed records are history, not current work.

If `check` returns the fixed missing state, ask Create or Skip. After an explicit Create decision, run `bun ${PARAX_ROOT}/bin/parax-todos.ts init`; TypeScript creates the exact empty formal structure; then run `check` again and continue with its canonical result. Do not stage or write formal Markdown. Skip ends this TODO step without writes or stats.

If `check` exits `2` with `{status, target, content}` for a malformed existing file, show the validation error and ask Reorganize or Keep. After an explicit Reorganize decision, rebuild every item from the returned raw `content`: keep every existing item, its wording, and any existing `parax-todo-id`, and fill in missing required fields. Write them with the Write tool as one reorganize JSON input in the shape documented in `${PARAX_ROOT}/docs/TODOS-format.md`, then run:

```bash
bun ${PARAX_ROOT}/bin/parax-todos.ts reorganize "$TODO_INPUT"
```

TypeScript rewrites the whole file in the formal structure and strictly reads it back; then run `check` again and continue with its canonical result. Keep leaves the TODOs untouched this round and ends this TODO step without stats.

For a canonical file, compare each returned `open` record with the real shipped diff, exact release scope, and its pending-ship annotation. Complete only an item whose whole `what` is satisfied; uncertain items stay open. An item that already has `fixed` is completed directly. An item without `fixed` whose completion the diff and commits clearly prove first gets the pending-ship annotation: use the Write tool to create a temporary JSON input with its `id`, the current Skill name, branch, and UTC date in the documented order, and run:

```bash
bun ${PARAX_ROOT}/bin/parax-todos.ts annotate-fixed "$TODO_INPUT"
```

Then, for each proven item, use the Write tool to create one temporary semantic JSON input containing `id`, the exact `X.Y.Z` release version, and UTC `YYYY-MM-DD` date in the documented order, and run:

```bash
bun ${PARAX_ROOT}/bin/parax-todos.ts complete "$TODO_INPUT"
```

An exact completed retry is a no-op. A different version or date for the same completed ID is a conflict and stops this TODO step. Finish with `bun ${PARAX_ROOT}/bin/parax-todos.ts stats` and include completed IDs plus remaining priority counts in the release summary.

If any TODO mutation exits nonzero, retain its input and original diagnostic and run
`bun ${PARAX_ROOT}/bin/parax-todos.ts check`. Use only its parsed canonical result to match the
intended complete content, together with the exact returned `id` when the command returned one. If saving is confirmed,
do not repeat the operation. If it is reliably confirmed unsaved, follow the caller's existing failure rule.
A missing result means the file is absent; invalid data, a failed read, or unmatched content leaves saving
unconfirmed and stops this TODO flow. Do not infer zero writes from an error, add an automatic retry,
replace the original approval, or roll back other successful artifacts.

A TODO write failure never stops Ship: after the check above confirms and reports the actual result, continue the release.
