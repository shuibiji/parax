/**
 * @fileoverview 构建发布阶段只看源码的轻量设计检查说明
 */

// 七项设计判断，内容与 Plan Design Review 的定义一致，轻量设计检查和 Design Review 的源码核对共用
export const LITMUS_CHECKS = [
    "Is the application, service, or screen purpose immediately recognizable?",
    "Is there one strong visual anchor?",
    "Can the page be understood by scanning headlines alone?",
    "Does each section have one job?",
    "Is every card necessary?",
    "Does motion improve hierarchy or atmosphere?",
    "Would the design still feel premium with all decorative shadows removed?",
];

// 硬性拒绝项，内容与 Plan Design Review 的定义一致，轻量设计检查和 Design Review 的源码核对共用
export const HARD_REJECTIONS = [
    "a generic SaaS card-grid first screen",
    "beautiful imagery with weak identity",
    "a strong headline without a clear action",
    "busy imagery behind text",
    "sections repeating the same mood or promotional claim",
    "a carousel without a narrative purpose",
    "app UI that stacks cards instead of providing a layout",
];

/**
 * 生成 Claude 宿主上一次只读的 Codex 轻量设计检查
 */
function codexDesignCheck(): string {
    const litmus = LITMUS_CHECKS.map((item, index) => `${index + 1}. ${item}`).join(" ");
    const rejections = HARD_REJECTIONS.map((item, index) => `${index + 1}. ${item}`).join("; ");
    return `

### Codex design check (automatic when available)

Probe with \`bun "\${PARAX_ROOT}/bin/parax-codex.ts" probe\`. Exit 0 is available; any other result
skips this check with a short note. When available, run one read-only lightweight design check on
this diff through the existing adapter, which uses reasoning effort \`high\` and \`web_search="cached"\`:

\`\`\`bash
CODEX_TIMEOUT_MS=300000 bun "\${PARAX_ROOT}/bin/parax-codex.ts" run consult high <<'PARAX_DESIGN_LITE'
Review the git diff on this branch for design quality. Answer each of these 7 litmus checks with YES or NO: ${litmus} List every hard rejection that applies: ${rejections}. Then give at most the 5 most important design findings, each citing file:line.
PARAX_DESIGN_LITE
\`\`\`

Use Bash timeout 360000, above the adapter's internal 300000ms clock. Only \`status:"ok"\` with
non-empty \`agent_text\` is usable. Auth failure, timeout, empty output, or any other error never
blocks Ship: note it briefly and continue. Present usable output under \`CODEX (design):\`, merged
with the static findings above, and route its findings through the same three paths.`;
}

/**
 * 生成发布阶段的轻量设计检查说明
 *
 * 由 ship Skill 在差异涉及前端文件时消费；Claude 宿主附带一次只读的 Codex 轻量设计检查
 * @param hostName 构建目标宿主
 * @returns 静态检查、发现分流、记录写入和可选 Codex 检查的规则
 */
export function genDesignReviewLite(hostName: string): string {
    return `## Design Review Lite — frontend diffs only

Run this section only when the Ship diff touches frontend files. A diff with only backend code, docs,
tests, or generated metadata skips it and writes no ledger row.

This is a static source pass, not a browser review. First run
\`bun "\${PARAX_ROOT}/bin/parax-design.ts" system check\`:

- Exit zero with \`status:"missing"\`: the project has no design system; check against general design
  principles.
- Exit zero with \`status:"canonical"\`: check every item against the returned complete design system
  (\`content\` and its eight \`sections\`); do not report anything it explicitly approves.
- Any nonzero exit: the root design system is malformed or unreadable. STOP; do not treat it as
  absent.

Do not read the returned \`target\` or root \`DESIGN.md\` directly.

Read each changed frontend file in full, not just the diff hunks, together with the related tests.
Check six categories:

1. Formulaic design: purple-to-blue gradients, three columns of colored circle icon plus title plus
   two-line description, decorative colored circle icons, nearly everything centered, one large
   border radius on every element, and generic hero copy.
2. Typography: body text under 16px, more than 3 font families added by the change, skipped heading
   levels, and blacklisted fonts (Papyrus, Comic Sans, Lobster, Impact, Jokerman).
3. Spacing and layout: spacing that breaks the values DESIGN.md defines, fixed widths without
   responsive handling, body text containers without a max width, new \`!important\`, overflow and
   clipping, and fixed positioning.
4. Interaction, states, and accessibility: interactive elements missing hover or focus states,
   \`outline\` removed without a replacement focus style, tap targets under 44px; loading, empty,
   error, disabled, and validation states the diff changed; semantic structure, labels, focus order,
   keyboard reachability, obvious contrast problems, and whether the page responds to a
   reduced-motion preference.
5. Drift from DESIGN.md, when it exists: colors outside the palette, fonts outside the type list,
   spacing outside the agreed values, and unconfirmed changes to fonts, colors, spacing, radius,
   shadow, or motion.
6. Whether the diff removes or bypasses existing visual or interaction tests.

Do not report patterns DESIGN.md explicitly approves, third-party or vendor styles, CSS reset or
normalize files, test fixtures, or generated or minified styles.

Route every finding into one of three paths:

- **AUTO-FIX**: a mechanical defect that needs no design choice, can be judged with certainty, and
  has a fixed remedy, such as \`outline\` removed without a replacement focus style, a new
  \`!important\`, or body text under 16px.
- **ASK**: a finding with evidence whose fix needs a design choice, such as formulaic design, type
  structure, spacing choices, missing interaction states, or drift from DESIGN.md.
- **Visual recommendation**: anything that can only guess at visual intent. Name the location and
  recommend \`/parax-design-review\` against the running page; do not fix it automatically.

Hand AUTO-FIX and ASK findings to Ship's unified Fix-First flow: it fixes AUTO-FIX findings
automatically and reruns the affected free tests, and raises each ASK finding as a decision for the
user with a recommended fix.

After the static checks and classification, and before any Codex check below, write exactly one
branch-scoped row:

\`\`\`bash
echo '{"type":"design-review-lite","status":"<clean|issues_found>","frontend_files":N,"findings":N,"mechanical_issues":N,"unresolved_visual_recommendations":N}' | bun "\${PARAX_ROOT}/bin/parax-review-log.ts" write
\`\`\`

Substitute every placeholder from this pass. \`findings\` is the total of this static pass: AUTO-FIX,
ASK, and visual recommendations all count. \`mechanical_issues\` is the number of mechanical defects
actually fixed when the row is written; the fixes run later in Fix-First, so defects not yet fixed do
not count. \`unresolved_visual_recommendations\` is the number of visual recommendations. \`status\` is
\`clean\` only when \`findings\` is 0, otherwise \`issues_found\`. The row omits \`plan\`. It records
only this static pass: later Codex findings go to the same disposition and are never written back
into it.${hostName === "codex" ? "" : codexDesignCheck()}`;
}
