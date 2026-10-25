# TODOS Format

ParaX and the user share one formal backlog at `<repository-root>/TODOS.md`. The path and filename are fixed. Skills decide which semantic operation is needed, the model supplies one temporary JSON object, and `bin/parax-todos.ts` performs every formal read or write. Consumers continue from the CLI's strictly parsed JSON response and never read the formal Markdown file directly.

## Canonical structure

```markdown
# TODOS

## <Skill or component>

<!-- parax-todo-id: <stable generated ID> -->
### <Title>

**What:** One-line observable work

**Why:** Concrete problem or user value

**Context:** Evidence and location detail needed to resume

**Effort:** S | M | L | XL
**Priority:** P0 | P1 | P2 | P3 | P4
**Depends on:** <prerequisites>
**Blocked by:** <blockers>
**Fixed:** <skill> on <branch> (YYYY-MM-DD), pending ship

## Completed

<!-- parax-todo-id: <same stable ID> -->
### <Title>

<the original item fields>
**Completed:** vX.Y.Z (YYYY-MM-DD)
```

The document starts at byte zero with exactly one `# TODOS` heading. `## Completed` occurs exactly once and is the final H2 boundary. Every other H2 is a non-empty, unique component containing at least one open item. Components use ascending code-point order. Open items use ascending priority, title, and ID order within a component. Completed items use ascending `Completed` value, title, and ID order.

Every item has one `parax-todo-id` marker immediately followed by one non-empty H3 title. `What`, `Why`, `Context`, `Effort`, and `Priority` are required in that order. `Depends on` and `Blocked by` are optional and retain that order. `Fixed` is optional only for open items and follows the dependency fields. `Completed` is required only for completed items and is their final field; completed items never retain `Fixed`. Unknown live H1-H3 headings and field-shaped nodes are invalid. Heading-shaped examples are ignored only inside balanced Markdown fences. Other prose is preserved when a point update does not own it.

Priority meanings:

- **P0** — Blocking: must be done before the next release.
- **P1** — Critical: should be done this cycle.
- **P2** — Important: do it once P0 and P1 are clear.
- **P3** — Nice to have: revisit after usage data.
- **P4** — Someday: a good idea with no urgency.

The formal file must be a regular non-symlink file no larger than 2 MiB. It uses valid UTF-8, LF line endings, no NUL, and exactly one final newline. New files use mode `0600`; updates preserve the existing mode.

## Temporary semantic inputs

`add`, `annotate-fixed`, `complete`, and `reorganize` each accept exactly one JSON file path. The path may be outside the repository because the file is temporary semantic input, not a formal artifact. The input must be a regular non-symlink file no larger than 256 KiB (2 MiB for `reorganize`). It must be valid UTF-8 JSON with no unknown fields, the listed field order, and non-empty required fields; indentation and line endings do not matter.

`add` input:

```json
{
  "component": "<component>",
  "title": "<title>",
  "what": "<what>",
  "why": "<why>",
  "context": "<context>",
  "effort": "S | M | L | XL",
  "priority": "P0 | P1 | P2 | P3 | P4",
  "dependsOn": "<optional prerequisites>",
  "blockedBy": "<optional blockers>",
  "sourceKey": "<stable workflow identity>"
}
```

The two optional fields are omitted when absent. When present, `dependsOn` precedes `blockedBy`, and `sourceKey` remains the final field.

`annotate-fixed` input:

```json
{
  "id": "<exact TODO ID>",
  "skill": "<skill>",
  "branch": "<branch>",
  "date": "YYYY-MM-DD"
}
```

`complete` input:

```json
{
  "id": "<exact TODO ID>",
  "version": "X.Y.Z",
  "date": "YYYY-MM-DD"
}
```

`reorganize` input lists every open and completed item after reorganization:

```json
{
  "open": [
    {
      "component": "<component>",
      "title": "<title>",
      "what": "<what>",
      "why": "<why>",
      "context": "<context>",
      "effort": "S | M | L | XL",
      "priority": "P0 | P1 | P2 | P3 | P4",
      "dependsOn": "<optional prerequisites>",
      "blockedBy": "<optional blockers>",
      "id": "<existing TODO ID>",
      "fixed": {
        "skill": "<skill>",
        "branch": "<branch>",
        "date": "YYYY-MM-DD"
      }
    }
  ],
  "completed": [
    {
      "component": "<component>",
      "title": "<title>",
      "what": "<what>",
      "why": "<why>",
      "context": "<context>",
      "effort": "S | M | L | XL",
      "priority": "P0 | P1 | P2 | P3 | P4",
      "sourceKey": "<stable workflow identity>",
      "version": "X.Y.Z",
      "date": "YYYY-MM-DD"
    }
  ]
}
```

Every item carries the `add` fields. An item that already has an ID in the original file keeps it as `id` and omits `sourceKey`; an item without one carries `sourceKey` instead, in the same position. An open item that already has a `Fixed` line carries `fixed`; every completed item carries `version` and `date`.

## Commands

- `check`: strictly parse the fixed root file. Missing returns exit `3` with `{status,target}`. Canonical returns exit `0` with `{status,target,content,open,completed}`. An existing malformed candidate returns exit `2` with `{status,target,content}`, where `content` is the unparsed original text, and explains the error on stderr; a candidate that cannot be read as text returns exit `2` with the error on stderr only.
- `init`: create the empty canonical document when the file is missing. A canonical existing file is preserved as an idempotent no-op. An invalid existing candidate is rejected.
- `add <input-json-path>`: create one open item or point-update the open item with the same stable identity. The ID is derived from `component` and `sourceKey`. An identical retry is a no-op. Once `Fixed` exists, the semantic fields are immutable: an exact retry is a no-op and changed content is rejected. A retry for an already completed identity follows the same immutable rule.
- `annotate-fixed <input-json-path>`: upsert the `Fixed` field on one exact open ID. An identical retry is a no-op. A completed ID is preserved as an idempotent no-op so a retried workflow can continue to `complete`.
- `complete <input-json-path>`: require a prior `Fixed` field, remove the item from its open component, remove `Fixed`, and append `Completed` before deterministically sorting the completed section. An exact completed retry is a no-op. A different version or date for the same completed ID is rejected.
- `reorganize <input-json-path>`: for a malformed existing file only. Rewrite the whole file in the canonical structure from the input, publish it with one atomic replacement, and strictly read it back. Items with `id` keep it; the others derive their ID from `component` and `sourceKey`. Only the listed items are written. A file that is already canonical is left unchanged.
- `stats`: strictly parse the canonical file and return open, completed, and open-priority counts. Missing or malformed input is rejected.

`reorganize` is the only whole-file rewrite and takes semantic JSON. Only Ship may invoke `complete` and `reorganize`; other Skills can propose or approve `add`, and a workflow with proven implementation evidence can invoke `annotate-fixed`.

## Publication and failures

Every mutation takes a cross-process `TODOS.md` lock, removes only recognized interrupted atomic temporary files, computes the transition from a canonical state, and uses same-directory atomic replacement. It then strictly reads the published bytes back before reporting success. ParaX's concurrent writers are serialized by the lock. A stale ParaX lock is recovered by the shared lock implementation. Interrupted writes leave the last complete formal file in place, and the next mutation removes only recognized `TODOS.md.<pid>.<uuid>.tmp` files. Unrelated files are preserved.

Missing optional content is not malformed content: `check` alone returns the fixed missing state. Every mutation except `reorganize` either creates the explicitly defined initial state or requires a canonical existing file as documented above. Existing malformed bytes (outside `reorganize`), stale semantic assumptions, repeated-identity conflicts, and unsupported lifecycle transitions stop without overwriting the formal file.

If any TODO mutation exits nonzero, retain its input and original diagnostic and run
`bun ${PARAX_ROOT}/bin/parax-todos.ts check`. Use only its parsed canonical result to match the
intended complete content, together with the exact returned `id` when the command returned one. If saving is confirmed,
do not repeat the operation. If it is reliably confirmed unsaved, follow the caller's existing failure rule.
A missing result means the file is absent; invalid data, a failed read, or unmatched content leaves saving
unconfirmed and stops this TODO flow. Do not infer zero writes from an error, add an automatic retry,
replace the original approval, or roll back other successful artifacts.
