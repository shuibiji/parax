/**
 * @fileoverview 构建设计原型的来源选择、生成和交付规则
 */
import {genBrowserCapabilityProbe} from "./gen-browser-capability-probe.ts";

/**
 * 为 Design HTML 生成准确来源、成品读写和预览命令
 *
 * 由 design-html 消费
 * @param hostName 目标宿主名称
 * @returns 单页原型规则
 */
export function genDesignHtmlPolicy(hostName: string): string {
    return `## HTML Prototype Policy

Build one page per invocation. An exact source named by the user or an exact \`PLAN_FILE\`
carried by the current workflow takes precedence. Do not replace it with a discovered file.
When the source is a Plan, use the selected complete \`PLAN_SNAPSHOT\` from the Plan selection
block in Step 0. Do not read the formal Plan a second time.

When no exact source is given, discover these four sources independently before routing:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-design.ts" approval list
bun "\${PARAX_ROOT}/bin/parax-design.ts" finalized list
find "\${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG/designs" -maxdepth 2 -type f \\
  -name 'variant-*.png' -print0 2>/dev/null | xargs -0 -r ls -t 2>/dev/null
\`\`\`

Use the Plan selection block once to find and read the current branch's formal Plan when
applicable. The two lists validate metadata-backed directories; inspect the actual file mtimes
of their \`approved.json\` and \`finalized.*\`, not list order or directory dates, to
identify each most recently modified source. A failed list/read is not an empty list.
The variant listing is discovery, never image approval. Consume the shared \`system check\`
result: use its complete canonical \`content\` when present, accept only its explicit missing
state, and stop on malformed output. Do not read root DESIGN.md directly.

- **Case A — approved.json exists:** read the chosen directory with
  \`parax-design.ts approval read "<exact-design-dir>"\`. Consume all five fields and
  Read its exact \`variant-<approved_variant>.png\` pixels and feedback. Use an applicable
  formal Plan for design context, not to replace the approved image. Only when a prior
  finalized artifact also exists, ask Evolve or Start fresh; Evolve reads its actual
  complete source with \`parax-design.ts finalized read "<exact-design-dir>"\` and
  preserves user edits. Start fresh uses the approved image.
- **Case B — Plan and/or unapproved variants, no approval:** read the complete selected
  Plan and any actual variant pixels for context. Offer \`/parax-design-shotgun\`, direct
  Plan-to-HTML, or a user-supplied PNG. Direct Plan-to-HTML requires an actual Plan;
  an unapproved variant alone cannot authorize it or count as an approved reference.
- **Case C — neither approval, Plan nor variants:** offer preceding design work or a
  freeform description. A prior prototype alone does not trigger Evolve automatically.

If separately discovered sources concern different screens or tasks, show their exact paths
and purposes and confirm which apply before combining them. A Plan's Approved Mockups row
uses its recorded \`screen\`, \`path\`, \`direction\` and \`notes\`; Read the recorded PNG,
not today's approval in its directory. A user-supplied PNG requires reading its pixels
but not manufacturing an approval. Evolve with directly supplied prototype source
reads that source in full; if selected metadata exists, a failed read is not permission
to bypass it. Ask for a screen name when the selected source does not supply one.
Show the actual mode, visual reference, Plan, design-system source and screen.

Reading an old choice does not record new Taste. Start fresh selects sources again; Evolve uses only
sources actually read and carried forward in this invocation. Do not infer missing historical sources.

Prepare the current screen/date output directory through TypeScript:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-design.ts" finalized prepare "<screen>"
\`\`\`

Retain the returned \`designDir\` as \`DESIGN_DIR\`. Analyze the exact source into colors, font choices,
spacing, components, hierarchy and layout. Define the primary interaction, key states, keyboard path,
accessible names and acceptance checks before generating.

### Pretext and preview

First choose the Pretext layout tier from the page type and state why, with the API it actually needs:
Simple layout or Card/grid uses \`prepare\` plus \`layout\`; Chat/messaging uses \`prepareWithSegments\`
plus \`walkLineRanges\`; Content-heavy uses \`prepareWithSegments\` plus \`layoutNextLine\`; Complex
editorial uses the full engine with \`layoutWithLines\`. Record the chosen tier as \`pretext_tier\`.
Read the Pretext patterns section in Step 1 before generating. DOM and Canvas are
rendering choices, not tiers. Keep accessible semantic DOM for controls and reading order.

Then check the real project files for React, Svelte, or Vue. Without one,
generate standalone HTML without asking. With one, ask whether to generate standalone HTML
(recommended) or a component for that framework; for a component, then ask TypeScript or JavaScript.
Use \`finalized.html\`, \`finalized.tsx\`, \`finalized.jsx\`, \`finalized.svelte\` or \`finalized.vue\`.
Svelte/Vue language choice is expressed in the component.

For standalone HTML, write a staged template with exactly \`<!-- PARAX_PRETEXT_BUNDLE -->\` and inline
the committed \`assets/pretext/pretext.js\` from the runtime directory (its LICENSE sits beside it):

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-design-html.ts" inline "<template.html>" "<staged-finalized.html>"
\`\`\`

Use \`Pretext\` from that bundle. When the local file cannot be read, import it from the network instead,
\`import { prepare, layout, prepareWithSegments, walkLineRanges, layoutNextLine, layoutWithLines } from 'https://esm.sh/@chenglou/pretext'\`,
and add an \`<!-- FALLBACK: local assets/pretext/pretext.js missing, using esm.sh -->\` comment. For a
framework component, add \`@chenglou/pretext\` with the package manager matching the project's lockfile
(bun, pnpm, or yarn; npm when there is none) and import it the standard way. Keep the component in the
design directory; do not attach a business route unless the user later chooses Copy.

Pretext signatures:
- \`prepare(text, font, options?)\` and \`layout(prepared, maxWidth, lineHeight)\` for measurements.
- \`prepareWithSegments(text, font, options?)\` and \`layoutWithLines(prepared, maxWidth, lineHeight)\`
  for line text. Returned lines have \`text\`, \`width\`, \`start\`, \`end\`; calculate placement yourself.
- \`walkLineRanges(prepared, maxWidth, onLine)\` calls the callback for each line range.
- \`layoutNextLine(prepared, cursor, maxWidth)\` returns a line or null; start with
  \`{segmentIndex: 0, graphemeIndex: 0}\` and advance with \`line.end\`. Vary maxWidth to follow a shape.
Use \`result.lines.length\` and that count times lineHeight for rendered-line height rather than
assuming the aggregate agrees with returned lines. Do not invent x/y/state properties.
Wait for \`document.fonts.ready\`, rerun on \`ResizeObserver\`, and observe editable text changes with
\`MutationObserver\`. Preserve dark-mode intent and respect \`prefers-reduced-motion\`.

${genBrowserCapabilityProbe("design-html", hostName)}

Compile framework code before previewing it; component source is not a webpage. Open the actual
preview for the user and give its exact address: a local HTTP server or the staged file for vanilla,
the actual rendered preview URL for framework code. When the browser is available, load that page
(vanilla also via \`parax-browser.ts load-html "<staged-finalized.html>"\`) and capture all four widths:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-browser.ts" responsive "$DESIGN_DIR/screenshots" --widths "375,768,1024,1440"
\`\`\`

Inspect screenshots, Console, network and DOM at each width. Exercise the primary interaction,
keyboard focus, labels, required states, navigation, text wrapping and overflow. When the browser is
unavailable, the user reviews the existing preview, gives feedback, and confirms it before export and
save. Fix the exact staged file with targeted edits and repeat affected checks.
At ten refinement rounds ask whether to continue or finish.
Count only actual refinements after initial generation in this invocation.

### Save and handoff

Show the actual result, source paths, the four-width evidence (or the note that automatic viewport
verification was not run) and any remaining limitations. After page approval:
Offer root design-system export only when root DESIGN.md is absent, and finish its separate
complete-preview confirmation if accepted before writing finalized metadata. Then stage one JSON input with exactly \`source_mockup\`, \`source_plan\`, \`mode\`, \`pretext_tier\`,
\`framework\`, \`iterations\`, \`screen\`. Mode/source rules:

| Mode | source_mockup | source_plan |
|------|---------------|-------------|
| approved-mockup | actual selected PNG | actual consumed formal Plan or null |
| plan-driven | null | actual consumed formal Plan |
| freeform | null | null |
| evolve | actual retained PNG or null | actual retained formal Plan or null |

Use \`framework: vanilla|react|svelte|vue\`; \`pretext_tier\` records the selected strategy.
The writer derives \`html_file\`, \`date\`, and current \`branch\`, and saves exactly those ten fields.

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-design.ts" finalized write "$DESIGN_DIR" "<input.json>" "<validated-staged-output>" || exit $?
bun "\${PARAX_ROOT}/bin/parax-design.ts" finalized read "$DESIGN_DIR"
\`\`\`

Require successful commands and compare the returned metadata and complete \`content\` with the
approved file. Then ask Copy to project / Iterate more / Done. Copy reads
the exact target first, shows the integration change and obtains approval before changing it. Iterate
more preserves this invocation's mode and increments its actual refinement count. Done leaves project
source unchanged. A later invocation modifying an existing artifact uses evolve, not historical counts.
Never write TODOS.md from this skill. Recommend \`/parax-design-review\` without invoking it.`;
}
