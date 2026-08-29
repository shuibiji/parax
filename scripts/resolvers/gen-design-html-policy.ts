/**
 * @fileoverview 构建设计原型来源验证和交付规则
 */

import {genBrowserCapabilityProbe} from "./gen-browser-capability-probe.ts";

/**
 * 生成 Design HTML 阶段的原型构建规则
 *
 * 由 design-html Skill 在选择输入来源和生成原型时消费
 * @returns 原型来源构建验证和交付规则
 */
export function genDesignHtmlPolicy(): string {
    return `## HTML Prototype Policy

Select one exact source. Eligible types are an approved run, selected Plan/Approved Mockups run, image,
existing prototype, or freeform description. Run both listing commands when discovery is needed:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-design.ts run list
bun \${PARAX_ROOT}/bin/parax-design.ts finalized list
\`\`\`

An exact user-supplied run or artifact wins. Otherwise present every validated candidate and a
separate freeform option through AskUserQuestion, even when only one candidate is recommended. Never
choose by mtime or use the newest result implicitly. Every finalized command must exit zero before its
JSON can drive the next action. An empty \`finalized list\` result means no run contains finalized
state; a non-zero result means an existing candidate is incomplete, malformed, conflicting, or
unreadable and must STOP the workflow. Never reinterpret that failure as no candidate or raw-read a
finalized file to continue. For evolve, require an exact finalized run ID and read its metadata before
creating a new run:

\`\`\`bash
DESIGN_RUN_DIR="<exact-finalized-run-dir>" \\
bun \${PARAX_ROOT}/bin/parax-design.ts finalized read
\`\`\`

${genBrowserCapabilityProbe()}

Create one page per run:

\`\`\`bash
DESIGN_SCREEN="<one-page-name>" \\
DESIGN_BRANCH="<frozen-branch>" \\
DESIGN_KIND="html" \\
DESIGN_INPUT_TYPE="<plan|approved-run|image|prototype|description>" \\
DESIGN_INPUT_VALUE="<exact-source-identity>" \\
DESIGN_RUN_ID="<unique-run-id>" \\
bun \${PARAX_ROOT}/bin/parax-design.ts run create
\`\`\`

After detecting the repository framework, ask whether to produce standalone HTML or that framework's
\`tsx | svelte | vue\` output. The choice changes delivery, not visual scope.

**Standalone HTML:** write one staged template containing exactly
\`<!-- PARAX_PRETEXT_BUNDLE -->\`. Use only the pinned Pretext 0.0.8 API:
\`prepare\`, \`prepareWithSegments\`, \`layout\`, \`layoutWithLines\`, \`walkLineRanges\`,
\`layoutNextLine\`, and line fields \`text | width | start | end\`. Pretext 0.0.8's aggregate
\`lineCount\` and \`height\` can disagree with its returned lines in a real browser; use
\`result.lines.length\` as the operational line count and derive rendered height from that count.
Do not use callback/state shapes, \`x\`/\`y\` fields, a module import, a CDN, or an external script
source. Inline the audited IIFE through the production command:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-design-html.ts inline "<template.html>" "<staged-finalized.html>"
\`\`\`

**Framework output:** import \`@chenglou/pretext\` in the staged component. Do not install or edit the
business project. The finalized writer records the exact \`0.0.8\` dependency manifest for Implement.

Wait for \`document.fonts.ready\`, run the first layout, and rerun it from both a
\`ResizeObserver\` and a mutation observer when text or layout changes. Validate the staged output in
the local browser with all four widths; none may be skipped:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-browser.ts load-html "<staged-finalized.html>"
bun \${PARAX_ROOT}/bin/parax-browser.ts responsive "<evidence-directory>" --widths "375,768,1024,1440"
\`\`\`

At every width, inspect Console and network output, text wrapping, positive line count and height,
horizontal overflow, clipped controls, navigation, focus behavior, and the page's primary interaction.
Fix and rerun until all four pass. Network fallback for Pretext is a failure.

Finalize only through the exact run and exact source descriptor. The staged text must be valid UTF-8,
use LF only, contain no NUL byte, and end with exactly one newline:

\`\`\`bash
DESIGN_RUN_DIR="<exact-run-dir>" \\
DESIGN_FINALIZED_SOURCE_TYPE="<source-type-from-session>" \\
DESIGN_FINALIZED_SOURCE_VALUE="<source-value-from-session>" \\
DESIGN_FINALIZED_STAGED="<validated-staged-output>" \\
DESIGN_FINALIZED_OUTPUT_TYPE="<html|tsx|svelte|vue>" \\
bun \${PARAX_ROOT}/bin/parax-design.ts finalized write
\`\`\`

Strictly re-read the committed metadata before reporting completion:

\`\`\`bash
DESIGN_RUN_DIR="<exact-run-dir>" \\
bun \${PARAX_ROOT}/bin/parax-design.ts finalized read
\`\`\`

Then read the dependency handoff through its own strict output:

\`\`\`bash
DESIGN_RUN_DIR="<exact-run-dir>" \\
bun \${PARAX_ROOT}/bin/parax-design.ts finalized dependencies
\`\`\`

The returned \`finalized.json\`, canonical output, and framework \`dependencies.json\` are the only
machine handoff. Do not edit application code or the configured \`TODOS.md\` artifact. Recommend \`/implement\` for
integration and \`/design-review\` for comparison against a running page.`;
}
