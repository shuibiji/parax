# TODOS Format

ParaX and the user share one formal backlog at `<repository-root>/TODOS.md`. The path and filename are fixed. Skills choose the operation. Only `add`, `annotate-fixed`, `complete`, and `reorganize` take the path to a temporary JSON file prepared by the model. Skills use `bin/parax-todos.ts` for every formal TODO read or write. Consumers continue from the CLI's strictly parsed JSON response and never read the formal Markdown file directly.

## Canonical structure

```markdown
# TODOS

## <Skill or component>

<!-- parax-todo-id: <stable generated ID> -->
### <Title>
<!-- parax-todo-source: <encoded component>:<encoded sourceKey> -->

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
<!-- parax-todo-source: <encoded component>:<encoded sourceKey> -->

<the original item fields>
**Completed:** vX.Y.Z (YYYY-MM-DD)
```

The document starts at byte zero with exactly one `# TODOS` heading. `## Completed` occurs exactly once and is the final H2 boundary. Every other H2 is a unique component whose name is non-empty and has no surrounding whitespace. Components are sorted by name in ascending UTF-16 code unit order. Open items use ascending priority, title, and ID order within a component. Completed items use ascending `Completed` value, title, and ID order.

Every item has one `parax-todo-id` marker with a unique ID of 8 to 64 lowercase letters, digits, or hyphens that starts with a letter or digit, immediately followed by one non-empty H3 title without surrounding whitespace. `What`, `Why`, `Context`, `Effort`, and `Priority` are required in that order. `Depends on` and `Blocked by` are optional and retain that order. Each field appears at most once and has a non-empty value. `Fixed` is optional only for open items and follows the dependency fields. `Completed` is required only for completed items and is their final field; completed items never retain `Fixed`. Markdown fences must be closed, and headings or fields inside them are ignored as examples. Any H1 other than `# TODOS`, any H2 after `## Completed`, any H3 without its marker, and any unknown field inside an item are invalid. Other prose is preserved when a point update does not own it.

For items created with a `sourceKey`, the CLI writes a `parax-todo-source` comment after the title. It encodes the full `component` and `sourceKey` separately with `encodeURIComponent` and joins them with a colon. The comment stays with the item when it moves to `## Completed`.

Priority meanings:

- **P0** — Blocking: must be done before the next release.
- **P1** — Critical: should be done this cycle.
- **P2** — Important: do it once P0 and P1 are clear.
- **P3** — Nice to have: revisit after usage data.
- **P4** — Someday: a good idea with no urgency.

The formal file must be a regular non-symlink file containing valid UTF-8 text. CRLF line endings are accepted, and every write uses LF line endings. New files use mode `0600`; updates preserve the existing mode.

## Temporary semantic inputs

`add`, `annotate-fixed`, `complete`, and `reorganize` each accept exactly one JSON file path. The path may be outside the repository because the file is temporary semantic input, not a formal artifact. The input must be valid UTF-8 JSON. Include every required field and no unknown fields. Field order, indentation and line endings do not matter. Each text value must fit on one non-empty line.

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

`Completed` is reserved for the final section; use a component name other than `Completed` in add and reorganize inputs. Omit `dependsOn` and `blockedBy` when they do not apply.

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

Use the `add` fields with exactly one of `id` or `sourceKey`. Keep an existing ID as `id` and omit `sourceKey`; this writes no source comment. If that would lose a recorded source, leave the file untouched. For an item without an ID, supply `sourceKey` so the CLI generates the ID and source comment. An open item that already has a `Fixed` line carries `fixed`; every completed item carries `version` and `date`.

## Commands

- `check`: strictly parse the fixed root file. Missing returns exit `3` with `{status,target}`. Canonical returns exit `0` with `{status,target,content,open,completed}`. An existing malformed candidate returns exit `2` with `{status,target,content}`, where `content` is the unparsed original text, and explains the error on stderr; a candidate that cannot be read as text returns exit `2` with the error on stderr only.
- `init`: create the empty canonical document when the file is missing. A canonical existing file is preserved as an idempotent no-op. An invalid existing candidate is rejected.
- `add <input-json-path>`: create one open item or point-update the open item with the same stable identity, keeping its `Fixed` field. A missing file is created with this item. The ID is derived from `component` and `sourceKey`. If that ID already exists, `add` checks both values against the `parax-todo-source` comment on the open or completed item. If the source is missing or differs, `add` rejects the write and leaves the file unchanged. With a matching source, an identical retry is a no-op and any change to a completed item is rejected.
- `annotate-fixed <input-json-path>`: upsert the `Fixed` field on one exact open ID. An identical retry is a no-op. A completed ID is left unchanged as a no-op.
- `complete <input-json-path>`: remove the item from its open component, drop its `Fixed` field when present, and append `Completed` before deterministically sorting the completed section. A component left without items or notes is removed. An exact completed retry is a no-op. A different version or date for the same completed ID is rejected.
- `reorganize <input-json-path>`: for a malformed existing file only. Rewrite the whole file in the canonical structure from the input. Items with `id` keep it; the others derive their ID from `component` and `sourceKey`. Only the listed items are written. Use the returned original text, including notes outside items: if the input cannot preserve it without inventing missing facts, leave the file untouched. A file that is already canonical is left unchanged, and a missing file is rejected.
- `stats`: strictly parse the canonical file and return open, completed, and open-priority counts. Missing or malformed input is rejected.

`reorganize` is the only whole-file rewrite and takes semantic JSON. Only Ship may invoke `complete` and `reorganize`. Each Skill follows its own workflow and authorization for `add` and `annotate-fixed`, including the required approval or implementation evidence.

## Failures

Missing optional content is not malformed content: `check` alone returns the fixed missing state. Every mutation except `reorganize` either creates the explicitly defined initial state or requires a canonical existing file as documented above. Existing malformed bytes (outside `reorganize`), repeated-identity conflicts, and unsupported lifecycle transitions stop without overwriting the formal file.

Keep the input, original diagnostic, decisions, and confirmed receipts when a TODO write fails. If the command was rejected before writing (for example, an invalid input path or JSON), report the failed attempt without another check and follow the caller's failure rule.

If the write result is unclear and a dependent step or retry needs it, pass `check` as the only argument to the same `parax-todos.ts` used for the write. Compare the intended state with the canonical result: use the known item ID and its intended fields for a single item, or the intended document for init or reorganize. For add, structured `open` and `completed` items omit `sourceKey`, though `content` may include an encoded `parax-todo-source` comment; matching text alone does not identify this finding's item. A missing file or an identifiable target lacking the intended change means the change is not present now. If the state is confirmed, use it without replaying the write. If identity, content, or the read is inconclusive, report the result as unknown and pause only what depends on it. Keep other successes and do not retry automatically.
