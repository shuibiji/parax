/**
 * @fileoverview 构建设计原型的来源选择、生成和交付规则
 */
import {PRETEXT_HTML_SENTINEL, PRETEXT_VERSION} from "../../lib/design/design-pretext.ts";
import {genBrowserCapabilityProbe} from "./gen-browser-capability-probe.ts";

/**
 * 为 Design HTML 生成准确来源、成品读写和预览命令
 *
 * 由 design-html 消费
 * @param hostName 目标宿主名称
 * @param stage 当前原型阶段
 * @returns 单页原型规则
 */
export function genDesignHtmlPolicy(hostName: string, stage: string | undefined): string {
    if (stage === "source") {
        return `## HTML Prototype Policy

Build one page per invocation. An exact source named by the user or an exact \`PLAN_FILE\`
carried by the current workflow takes precedence. Do not replace it with a discovered file.
When the source is a Plan, use the selected complete \`PLAN_SNAPSHOT\` from the Plan selection
block in Step 0. Do not read the formal Plan a second time.

When no exact source is given, discover four sources independently. Run each block separately:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-design.ts" approval list
\`\`\`

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-design.ts" finalized list
\`\`\`

\`\`\`bash
find "\${PARAX_STATE_ROOT:-$HOME/.parax}/projects/\${PARAX_PROJECT_SLUG:-$SLUG}/designs/" -mindepth 2 -maxdepth 2 \\
  -type f -name 'variant-*.png' -exec ls -t -- {} +
\`\`\`

Use the Plan selection block once for the current branch's formal Plan, falling back to the latest formal Plan in the project if this branch has none.
Select the most recently modified applicable approval by its database update time, finalized page by
its \`metadata.html_file\`, and variant by its PNG. The variant listing is discovery, never image approval.
Each list row includes the approval or finalized metadata, the exact design directory, and \`mtimeMs\` from the approval record or page file. The newest applicable item comes first (later full path first on ties). Read full page content only after selection. Successful empty results are normal. If find returns no candidate output and its diagnostic says the
exact query root is missing, silently skip variant discovery. For any other lookup failure, report the
original diagnostic and keep successful results and explicit choices. Use a default branch only when its conditions are known:
in particular, a failed approval lookup does not establish the absence required for B or C.
Use the shared \`system check\` result: apply canonical \`content\`; missing is normal. On a real error,
report it and skip only work that needs the root system, including export. Do not read root DESIGN.md directly.

- **Case A: an approval exists.** Use the selected approval list row, including its exact directory
  and all five fields: \`approved_variant\`, \`feedback\`, \`date\`, \`screen\`, \`branch\`.
  For an explicitly named directory without that result, use
  \`bun "\${PARAX_ROOT}/bin/parax-design.ts" approval read "<exact-design-dir>"\`. Read the exact \`variant-<approved_variant>.png\`
  pixels and use the feedback. Use an applicable formal Plan for design context, not to replace the
  approved image. If this task has a prior finalized page and the user hasn't said whether to evolve it or start fresh,
  ask which they prefer.
  Start fresh keeps the selected approved image and applicable Plan.
- **Case B: Plan and/or unapproved variants, no approval.** Use the selected Plan snapshot
  if present. If a variant is available, read it for visual context and show the candidate PNG inline
  before asking the user to choose a source. The variant is still unapproved. Offer \`/parax-design-shotgun\`
  or a user-supplied PNG. Offer direct Plan-to-HTML only when a formal Plan is available.
- **Case C: neither approval, Plan nor variants.** Offer preceding design work (\`/parax-design-consultation\`, \`/parax-design-shotgun\`, or \`/parax-plan-design-review\` after obtaining a formal Plan) or a
  freeform description. A prior prototype alone does not trigger Evolve automatically.

If the user chooses Shotgun in Case B or a design skill in Case C, tell them which skill to run
and to return here afterward. End this invocation before asking for a screen name or preparing a directory.

Only if the sources you plan to combine conflict and the user hasn't said which to use,
show their exact paths, explain each source's purpose, and ask which belong on this page. A Plan's Approved Mockups row
uses its recorded \`screen\`, \`path\`, \`direction\` and \`notes\`; read the recorded PNG,
not today's approval in its directory. A user-supplied PNG requires reading its pixels
but not manufacturing an approval. If chosen for a new page, record its path in approved-mockup mode.

When evolving a published page from this skill, whether named directly or chosen from the list, run
\`bun "\${PARAX_ROOT}/bin/parax-design.ts" finalized read "<exact-design-dir>"\` once for the selected directory. Use its \`metadata\`
and complete \`content\`. Starting from that version preserves user edits. If the read fails, report the error
and skip only work that needs that page. For any other prototype, read its source file in full.
Ask for a screen name only if neither the user nor the selected source provides one.
Show the actual mode, visual reference, Plan, design-system source and screen.

Reading an old choice does not record new Taste. Evolve uses only sources actually read and
carried forward in this invocation. Do not infer missing historical sources.

Preserve the original screen name and path spelling for display. Resolve each selected source once
when reading it and carry that same path into Save. For storage, use one lowercase screen identifier
with words of letters or digits separated by hyphens (e.g. Queue details → queue-details). Use the
same identifier for prepare and the saved \`screen\` field:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-design.ts" finalized prepare "<screen-id>"
\`\`\`

Retain the returned \`designDir\` as \`DESIGN_DIR\`. Analyze the exact source into colors, font choices,
spacing, components, hierarchy and layout. Define the primary interaction, key states, keyboard path,
accessible names and acceptance checks before generating.
When building a new page from an approved PNG, match its layout and dimensions rather than changing them to simplify the code.
Honor the user's requested changes and use the applicable root design tokens for system-wide styles.`;
    }
    if (stage === "build") {
        return `### Pretext and preview

First choose the Pretext layout tier from the page type and state why, with the API it actually needs:
Simple layout or Card/grid uses \`prepare\` plus \`layout\`; Chat/messaging uses \`prepareWithSegments\`
plus \`walkLineRanges\`; Content-heavy uses \`prepareWithSegments\` plus \`layoutNextLine\`; Complex
editorial uses the full engine with \`layoutWithLines\`. Record the chosen tier as \`pretext_tier\`.
Read the Pretext patterns section in Step 1 before generating. DOM and Canvas are
rendering choices, not tiers. Keep accessible semantic DOM for controls and reading order.

For Evolve, keep the selected source's format and language unless the user requests a change.
For a new page, check the project for React, Svelte, or Vue. Without one,
generate standalone HTML without asking. With a supported framework, use the format the user requested.
If no format was specified for the new page, offer standalone HTML (recommended) or a component for that framework.
For a component, use the requested language or keep the source language. Ask about TypeScript or JavaScript only if the language is still undecided.
Generate, preview and refine a separate staged file with the chosen extension. For Evolve, start it
from the selected source. Use the staged file on Iterate more; only the writer publishes
\`finalized.html\`, \`finalized.tsx\`, \`finalized.jsx\`, \`finalized.svelte\` or \`finalized.vue\` after page approval.
Svelte/Vue language choice is expressed in the component.

For standalone HTML, write a staged template with exactly \`${PRETEXT_HTML_SENTINEL}\` and inline
the committed \`assets/pretext/pretext.js\` from the runtime directory (its LICENSE sits beside it):

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-design-html.ts" inline "<template.html>" "<staged-finalized.html>"
\`\`\`

On success use \`Pretext\` from that bundle and preview the returned \`targetPath\`. With the bundle missing or unreadable,
use the network import in the staged HTML instead:
\`import { prepare, layout, prepareWithSegments, walkLineRanges, layoutNextLine, layoutWithLines } from 'https://esm.sh/@chenglou/pretext'\`.
Import \`materializeLineRange\` as well when chat needs the actual line text. Preview the staged HTML directly.
Add an \`<!-- FALLBACK: ... -->\` comment giving the actual bundle error. For a template or output error,
report the original diagnostic and fix the affected stage; do not switch to the CDN.
For a framework component, reuse Pretext without reinstalling it if the project already pins version ${PRETEXT_VERSION}
and the component can import it. Otherwise, explain the package and lockfile changes and obtain approval before installing
\`@chenglou/pretext@${PRETEXT_VERSION}\` with the package manager that matches the project's lockfile.
Use bun, pnpm, or yarn for their respective lockfiles. Otherwise use npm, including when the project
has only a package-lock.json or has no lockfile. Use an exact dependency version and import from \`@chenglou/pretext\`. Keep the
component in the design directory. Resolve its imports from the owning project package: configure the preview bundler to resolve dependencies from that package’s node_modules even when the importing file lives outside the project; do not attach a business route unless the user later chooses Copy.

Pretext signatures:
- \`prepare(text, font, options?)\` and \`layout(prepared, maxWidth, lineHeight)\` for measurements.
- \`prepareWithSegments(text, font, options?)\` and \`layoutWithLines(prepared, maxWidth, lineHeight)\`
  for line text. Returned lines have \`text\`, \`width\`, \`start\`, \`end\`; place each line at a vertical offset of
  \`i * lineHeight\` from the top, where \`i\` starts at zero. The total height is \`result.lines.length * lineHeight\`.
- \`walkLineRanges(prepared, maxWidth, onLine)\` calls the callback for each line range.
- \`layoutNextLine(prepared, cursor, maxWidth)\` returns a line or null; start with
  \`{segmentIndex: 0, graphemeIndex: 0}\` and advance with \`line.end\`. Vary maxWidth to follow a shape.
Do not invent x/y/state properties.
Wait for \`document.fonts.ready\`, rerun on \`ResizeObserver\`, and observe editable text changes with
\`MutationObserver\`. In standalone HTML, make text editable with \`contenteditable\` and have the observer
prepare the changed text again and lay it out using the selected Pretext tier. Preserve dark-mode intent and respect \`prefers-reduced-motion\`.`;
    }
    if (stage === "preview") {
        return `${genBrowserCapabilityProbe("design-html", hostName)}

Compile framework code before previewing it; component source is not a webpage. When the browser
is available, load the staged page for verification
(vanilla also via \`bun "\${PARAX_ROOT}/bin/parax-browser.ts" load-html "<staged-finalized.html>"\`) and capture all four widths:

\`\`\`bash
PREVIEW_BASE="\${PARAX_STATE_ROOT:-$HOME/.parax}/projects/\${PARAX_PROJECT_SLUG:-$SLUG}/browser" &&
  mkdir -p "$PREVIEW_BASE" &&
  PREVIEW_SHOTS=$(mktemp -d "$PREVIEW_BASE/preview-XXXXXX") &&
  bun "\${PARAX_ROOT}/bin/parax-browser.ts" responsive "$PREVIEW_SHOTS" --widths "375,768,1024,1440"
\`\`\`

Match each entry in \`result.captures[]\` by \`width\` and open the returned \`path\`.
A linked worktree can redirect captures outside \`$PREVIEW_SHOTS\`.
Inspect screenshots, Console, network and DOM at each width. Exercise the primary interaction,
keyboard focus, labels, required states, navigation, text wrapping and overflow. During the browser check for
standalone HTML, temporarily lengthen the text in one editable element and check that it reflows without clipping.
Restore that element's original text. Fix any issues found in the exact staged file and repeat affected checks.
Open the actual preview for the user and give its exact address: a local HTTP server or the staged file for vanilla,
the actual rendered preview URL for framework code.
Follow the preview section for inline evidence and feedback.
Count only actual refinements after initial generation in this invocation. When the user approves the page, proceed to Save.
After ten refinements, ask whether to continue or finish only if the user has not already decided.`;
    }
    if (stage !== "save") {
        throw new Error(`unknown HTML prototype stage: ${stage}`);
    }
    return `### Save and handoff

Show the actual result, source paths, the four-width evidence (or the note that automatic viewport
verification was not run) and any remaining limitations. After page approval:
Offer root design-system export (Create / Skip) only if the retained root check returned \`missing\`
and the user has not already chosen. For Create, use the separate preview and confirmation from Design System Policy.
On later saves, use the \`canonical\` readback from a successful export. Honor an earlier Skip unless the user changes that choice.
If the user skips export or export fails, save the approved page independently. Report any actual export error.
Stage one JSON input with exactly \`source_mockup\`, \`source_plan\`, \`mode\`, \`pretext_tier\`,
\`framework\`, \`iterations\`, \`screen\`. For non-null sources, use the exact absolute PNG path for \`source_mockup\`
and the selected current-project \`parax-plan://<slug>/<plan_key>\` reference for \`source_plan\`. Mode/source rules:

| Mode | source_mockup | source_plan |
|------|---------------|-------------|
| approved-mockup | actual selected PNG | actual consumed formal Plan or null |
| plan-driven | null | actual consumed formal Plan |
| freeform | null | null |
| evolve | actual retained PNG or null | actual retained formal Plan or null |

Use \`framework: vanilla|react|svelte|vue\`; \`pretext_tier\` records the selected strategy.
The writer derives \`html_file\`, \`date\`, and current \`branch\`, and saves exactly those ten fields in the project database. The page stays on disk.

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-design.ts" finalized write "$DESIGN_DIR" "<input.json>" "<validated-staged-output>"
\`\`\`

On success, the writer returns the saved metadata and staged content. Check \`designDir\` and the ten fields in \`metadata\`
against this page's inputs and output, and complete \`content\` against the approved file. Hand off the
exact \`metadata.html_file\`. On failure, report the actual error, retain any successful root export,
and do not deliver an old page as this save. If the write outcome is unclear, use finalized read on the
exact directory and compare the same fields and content before any retry. A match needs no new write.

After saving, follow the user's stated next step. If they haven't chosen one for this save, offer Copy to project / Iterate more / Done.
For Copy, read an existing target before showing the integration change; for a new target show the proposed file. Obtain
approval before creating or changing it. Iterate more keeps the current staged preview and mode. When you leave the preview for good,
stop only the temporary preview server you started for this invocation. Done leaves project source unchanged. A later invocation modifying an existing artifact uses evolve, not historical counts.
Never write TODOS.md from this skill. Recommend \`/parax-design-review\` without invoking it.`;
}
