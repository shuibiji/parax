# Simplification Advice

The shared review step selects this material and owns execution, merging, scoring,
actions, and statistics. Inspect the complete actual target for structure the request
did not need. Suggestions require a concrete location, what can be removed, and what
replaces it. Use the real standard-library function or platform feature where applicable.

## Categories

- `delete`: unused code, extension points, or speculative features with no required consumer. State that no replacement is needed.
- `stdlib`: a hand-written implementation duplicates a suitable standard-library function. Name that function and preserve the required behavior.
- `native`: a dependency or custom layer duplicates an existing platform capability. Name the capability and check compatibility.
- `speculative`: a one-implementation abstraction, configuration nobody sets, or a layer with one caller adds no required behavior. Verify its actual contract before suggesting removal.
- `shrink`: the same behavior can be expressed in at least five fewer net lines. Show the shorter form.

## Preserve required behavior

Keep necessary tests, error paths, edge cases, input validation, security, and accessibility.
A required smoke test, self-check, or explicitly requested structure is not excess work.
A single implementation or small export alone does not prove that an interface is unnecessary.
Apply the calling review's suppressions to harmless repetition, style-only changes, and
problems already resolved in the complete diff. A defect in behavior, security, compatibility,
or data handling is checked by its ordinary domain, not reclassified as a structure suggestion.

## Output

After a successful check, output each suggestion as one JSON line:

`{"severity":"INFORMATIONAL","confidence":8,"path":"src/dates.ts","line":12,"category":"native","summary":"A dependency is used only for a date format supported by the target platform","fix":"Use Intl.DateTimeFormat with the existing locale and options","advisory":true,"checklist":"simplification"}`

Required fields are `severity`, `confidence`, `path`, `category`, `summary`, `advisory`, and
`checklist`. Severity is `INFORMATIONAL`, advisory is `true`, checklist is `simplification`,
and category is one of the five values above. Optional fields are `line`, `fix`, `evidence`,
and `lines_removable`; the last is the expected net reduction if adopted, not a completed edit.
A successful check with no suggestions outputs only `NO FINDINGS`. If the target cannot be
read or the check fails, preserve the actual failure under the calling review's protocol.

Suggestions remain advisory: the shared review step excludes them from defect counts and
quality-score deductions, asks before applying them, and records their actual execution and
results. A proposed reduction is not evidence that code was changed.
