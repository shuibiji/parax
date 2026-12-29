<!-- AUTO-GENERATED from ship/sections/todos.md.tmpl — do not edit directly -->
## Step 14: Maintain the shared backlog before commit

Run this after `NEW_VERSION` is final and after the release diff is known, but before Step 15 commits any release files:

Run:

```bash
bun "${PARAX_ROOT}/bin/parax-todos.ts" check
```

Treat exit `0` as the only canonical state and consume the returned `content`, `open`, and `completed` fields. Do not read the returned `target` or root `TODOS.md` directly. Exit `3` with `status: "missing"` is the fixed optional no-data state: skip optional context silently. Any other exit or malformed response: report the diagnostic and skip work that needs those records. Only Ship can reorganize an invalid file from its returned text. Completed records are history, not current work.

If `check` returns the fixed missing state, ask Create or Skip. After an explicit Create, run `bun "${PARAX_ROOT}/bin/parax-todos.ts" init`. `changed: true` created the empty file; go straight to stats. `changed: false` means a canonical file already exists; get its current open records with `check` before comparing them. Do not stage or write formal Markdown. Skip ends this TODO step without writes or stats.

If `check` exits `2` with `status: "invalid"` and raw `content`, show the validation error. Use that text to decide whether the documented input can preserve all original content, including notes outside items, without inventing missing facts. If not, explain what would be lost or is unknown, leave the original untouched and continue Ship without stats. Otherwise ask Reorganize or Keep. Keep leaves the file untouched and ends this TODO step without stats. After an explicit Reorganize, retain every open and completed item, its wording and any existing ID, using the input shape in `${PARAX_ROOT}/docs/TODOS-format.md`. Use the host's file editor for the temporary JSON; assign its quoted absolute path to `TODO_INPUT` on a separate line before running the write command in the same shell call.

```bash
bun "${PARAX_ROOT}/bin/parax-todos.ts" reorganize "$TODO_INPUT"
```

Reorganize returns a status, not a list of items. Use `check` to get the current open records and their IDs for the comparison. Reuse a current snapshot if recovery already supplied it.

For a canonical file, compare each returned `open` record with the release diff, commits, and scope already collected. Complete only an item whose whole `what` the diff and commits clearly prove done; uncertain items stay open. For each proven item prepare `id`, the exact `X.Y.Z` release version, and UTC `YYYY-MM-DD` date. Use the host's file editor for the temporary JSON; assign its quoted absolute path to `TODO_INPUT` on a separate line before running the write command in the same shell call.

```bash
bun "${PARAX_ROOT}/bin/parax-todos.ts" complete "$TODO_INPUT"
```

An exact completed retry is a no-op. A different version or date for the same completed ID is a conflict: report the diagnostic, leave that item unchanged and do not retry it. Continue with independent proven items and the existing stats step.

For the release summary, report Created or Reorganized only for a `changed: true` receipt from init or reorganize, respectively. With `changed: false`, report the existing canonical file. Count and list this run's newly completed IDs from `changed: true` completion receipts; identify already-completed IDs as unchanged, and report the current state separately when recovery found it without a write receipt. Report zero newly completed only when all outcomes are known; if any remain unknown, give the confirmed count and name those unresolved items. When existing results show the file is canonical, run `bun "${PARAX_ROOT}/bin/parax-todos.ts" stats`; use `stats.open` for the remaining total and `stats.priorities` for the breakdown. If stats fails, report its diagnostic and keep the confirmed IDs and maintenance results without inventing counts.

Keep the input, original diagnostic, decisions, and confirmed receipts when a TODO write fails. If the command was rejected before writing (for example, an invalid input path or JSON), report the failed attempt without another check and follow the caller's failure rule.

If the write result is unclear and a dependent step or retry needs it, pass `check` as the only argument to the same `parax-todos.ts` used for the write. Compare the intended state with the canonical result: use the known item ID and its intended fields for a single item, or the intended document for init or reorganize. For add, structured `open` and `completed` items omit `sourceKey`, though `content` may include an encoded `parax-todo-source` comment; matching text alone does not identify this finding's item. A missing file or an identifiable target lacking the intended change means the change is not present now. If the state is confirmed, use it without replaying the write. If identity, content, or the read is inconclusive, report the result as unknown and pause only what depends on it. Keep other successes and do not retry automatically.

Report a TODO failure and continue the release even if the TODO result is unknown.
