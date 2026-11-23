# TODOS Format

ParaX and the user share one formal backlog at `<repository-root>/TODOS.md`. The path and filename are fixed. Skills choose the operation. Only `add`, `annotate-fixed`, `complete`, and `reorganize` take the path to a temporary JSON file prepared by the model. `bin/parax-todos.ts` performs every formal read or write. Consumers continue from the CLI's strictly parsed JSON response and never read the formal Markdown file directly.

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

The document starts at byte zero with exactly one `# TODOS` heading. `## Completed` occurs exactly once and is the final H2 boundary. Every other H2 is a unique component whose name is non-empty and has no surrounding whitespace. Components are sorted by name in ascending UTF-16 code unit order. Open items use ascending priority, title, and ID order within a component. Completed items use ascending `Completed` value, title, and ID order.

Every item has one `parax-todo-id` marker with a unique ID of 8 to 64 lowercase letters, digits, or hyphens that starts with a letter or digit, immediately followed by one non-empty H3 title without surrounding whitespace. `What`, `Why`, `Context`, `Effort`, and `Priority` are required in that order. `Depends on` and `Blocked by` are optional and retain that order. Each field appears at most once and has a non-empty value. `Fixed` is optional only for open items and follows the dependency fields. `Completed` is required only for completed items and is their final field; completed items never retain `Fixed`. Markdown fences must be closed, and headings or fields inside them are ignored as examples. Any H1 other than `# TODOS`, any H2 after `## Completed`, any H3 without its marker, and any unknown field inside an item are invalid. Other prose is preserved when a point update does not own it.

Priority meanings:

- **P0** — Blocking: must be done before the next release.
- **P1** — Critical: should be done this cycle.
- **P2** — Important: do it once P0 and P1 are clear.
- **P3** — Nice to have: revisit after usage data.
- **P4** — Someday: a good idea with no urgency.

The formal file must be a regular non-symlink file containing valid UTF-8 text. CRLF line endings are accepted, and every write uses LF line endings. New files use mode `0600`; updates preserve the existing mode.

## Temporary semantic inputs

`add`, `annotate-fixed`, `complete`, and `reorganize` each accept exactly one JSON file path. The path may be outside the repository because the file is temporary semantic input, not a formal artifact. The input must be valid UTF-8 JSON with no unknown fields, every required field, the listed field order, and each text value on one non-empty line; indentation and line endings do not matter.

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

`Completed` is reserved for the final section; use a component name other than `Completed` in add and reorganize inputs. The two optional fields are omitted when absent. When present, `dependsOn` precedes `blockedBy`, and `sourceKey` remains the final field.

`annotate-fixed` input:

```json
{
  "id": "<exact TODO ID>",
  "skill": "<lowercase Skill name>",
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
        "skill": "<lowercase Skill name>",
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
- `add <input-json-path>`: create one open item or point-update the open item with the same stable identity, keeping its `Fixed` field. A missing file is created with this item. The ID is derived from `component` and `sourceKey`. An identical retry is a no-op. A completed identity is immutable: an exact retry is a no-op and changed content is rejected.
- `annotate-fixed <input-json-path>`: upsert the `Fixed` field on one exact open ID. An identical retry is a no-op. A completed ID is left unchanged as a no-op.
- `complete <input-json-path>`: remove the item from its open component, drop its `Fixed` field when present, and append `Completed` before deterministically sorting the completed section. A component left without items or notes is removed. An exact completed retry is a no-op. A different version or date for the same completed ID is rejected.
- `reorganize <input-json-path>`: for a malformed existing file only. Rewrite the whole file in the canonical structure from the input, publish it with one atomic replacement, and strictly read it back. Items with `id` keep it; the others derive their ID from `component` and `sourceKey`. Only the listed items are written. Use the returned original text, including notes outside items: if the input cannot preserve it without inventing missing facts, leave the file untouched. A file that is already canonical is left unchanged, and a missing file is rejected.
- `stats`: strictly parse the canonical file and return open, completed, and open-priority counts. Missing or malformed input is rejected.

`reorganize` is the only whole-file rewrite and takes semantic JSON. Only Ship may invoke `complete` and `reorganize`; other Skills may propose an item and run `add` after the user approves it, and a workflow with proven implementation evidence can invoke `annotate-fixed`.

## Publication and failures

Every mutation that writes the formal file takes a cross-process `TODOS.md` lock, removes only recognized interrupted atomic temporary files, applies the transition from the starting state documented for that command, and uses same-directory atomic replacement. It then strictly reads the published bytes back before reporting success. ParaX's concurrent writers are serialized by the lock. A stale ParaX lock is recovered by the shared lock implementation. Interrupted writes leave the last complete formal file in place, and the next mutation removes only recognized `TODOS.md.<pid>.<uuid>.tmp` files. Unrelated files are preserved.

Missing optional content is not malformed content: `check` alone returns the fixed missing state. Every mutation except `reorganize` either creates the explicitly defined initial state or requires a canonical existing file as documented above. Existing malformed bytes (outside `reorganize`), repeated-identity conflicts, and unsupported lifecycle transitions stop without overwriting the formal file.

Keep the input, original diagnostic, decisions, and confirmed receipts when a TODO write fails. If the command was rejected before writing (for example, an invalid input path or JSON), report the failed attempt without another check and follow the caller's failure rule.

If the write result is unclear and a dependent step or retry needs it, pass `check` as the only argument to the same `parax-todos.ts` used for the write. Compare the intended state with the canonical result: use the known item ID and its intended fields for a single item, or the intended document for init or reorganize. For add, `sourceKey` is absent from the snapshot; matching text alone does not identify this finding's item. A missing file or an identifiable target lacking the intended change means the change is not present now. If the state is confirmed, use it without replaying the write. If identity, content, or the read is inconclusive, report the result as unknown and pause only what depends on it. Keep other successes and do not retry automatically.
