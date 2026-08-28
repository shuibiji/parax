# TODOS Format

ParaX and the user share one configured `TODOS.md` collaboration artifact. Local scope stores it in the project SLUG state; shared scope stores it at the project root. ParaX resolves the active path and only writes through `bin/parax-todos.ts` after the workflow has obtained the required decision.

## Canonical structure

```markdown
# TODOS

## <Skill or component>

<!-- parax-todo-id: <stable generated ID> -->
### <Title>

**What:** One-line observable work.

**Why:** Concrete problem or user value.

**Context:** Enough evidence and location detail to resume later.

**Effort:** S | M | L | XL
**Priority:** P0 | P1 | P2 | P3 | P4
**Depends on:** <prerequisites or None>
**Blocked by:** <blockers or None>

## Completed

<!-- parax-todo-id: <same stable ID> -->
### <Title>

<the original item fields>
**Completed:** vX.Y.Z (YYYY-MM-DD)
```

`Depends on` and `Blocked by` are optional. Open items require `What`, `Why`, `Context`, `Effort`, and `Priority`. ParaX-generated items also require a stable `parax-todo-id` marker. Unknown user prose is preserved.

## Commands

- `check`: classify the configured backlog as missing, canonical, disorganized, or invalid and return its resolved target path.
- `add`: add or update one approved item from JSON stdin. Identical reruns do not change the file.
- `annotate-fixed`: record a proven fix as pending ship without completing it.
- `complete`: move one exact ID to Completed with an npm-compatible three-part version and UTC date.
- `replace --staged <path>`: validate and atomically install a separately approved staged reorganization.
- `stats`: report open, completed, and open-priority counts.

The default path is the configured collaboration artifact: local scope stays under the ParaX state root and shared scope stays in the current Git repository. The optional `--target` override is diagnostic and valid only for `check`; every mutation resolves the configured path again. Staged replacement paths remain repository-contained. Automatic writes refuse disorganized and invalid files. Ship is the only workflow that completes items or replaces a disorganized backlog.
