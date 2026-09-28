<!-- AUTO-GENERATED from design-html/sections/pretext-patterns.md.tmpl — do not edit directly -->
## Pretext 0.0.8 patterns

Read this after choosing the page type and before generating the first page. Use the actual
`@chenglou/pretext` 0.0.8 signatures; the upstream examples that use `line.x`, `line.y`,
`line.state`, a null cursor or a four-argument `layoutNextLine` do not match this version.
In vanilla, take the functions from the inlined `Pretext`; in framework output, import them
from `@chenglou/pretext`. Wait for `document.fonts.ready` before preparing text.

| Page type | Actual API | How the page uses it |
| --- | --- | --- |
| Simple layout | `prepare` + `layout` | Compute text height when the container changes width |
| Card/grid | `prepare` + `layout` | Measure each card's real text before sizing its contents |
| Chat/messaging | `prepareWithSegments` + `walkLineRanges` | Count lines at candidate widths for a tight-fitting bubble |
| Content-heavy | `prepareWithSegments` + `layoutNextLine` | Give each next line the width available around an obstacle |
| Complex editorial | `prepareWithSegments` + `layoutWithLines` | Place each measured line yourself in DOM or Canvas |

For Simple layout and Card/grid, prepare each actual text/font pair once after fonts load.
On resize, use `layout(prepared, element.clientWidth, lineHeight)` to size its text area;
when editable content or its font changes, prepare again before relayout. Do not force a
fixed card height that clips translated or edited content.

For Chat/messaging, `walkLineRanges(prepared, width, onLine)` calls `onLine` once per line
with a `{width, start, end}` range, not `(lineCount, startIdx, endIdx)`. Count those
callbacks at candidate widths to find the narrowest bubble that preserves the selected
line count. Use `materializeLineRange(prepared, range)` only when the actual text is needed.

For Content-heavy, start with `{segmentIndex: 0, graphemeIndex: 0}`. Call
`layoutNextLine(prepared, cursor, availableWidth)` for each line; calculate the available
width from that line's position and obstacles, then advance with `cursor = line.end`.
The result has `text`, `width`, `start`, and `end`, not coordinates or a `state` property.
Calculate the line's x/y position and total height in the page code.

For Complex editorial, `layoutWithLines(prepared, width, lineHeight)` returns `lines`
with `text`, `width`, `start`, and `end`. Position each line with its index and chosen
line height; use `lines.length * lineHeight` for the rendered-line height. Do not assume
that the result's aggregate height equals the positioned lines' height.

Keep controls and reading order in accessible DOM even if measured text is painted on
Canvas. Relayout on `ResizeObserver`; re-prepare changed editable text through
`MutationObserver`. At preview, verify that the chosen API is actually called on load
and after text/width changes, not merely present in the bundle.
