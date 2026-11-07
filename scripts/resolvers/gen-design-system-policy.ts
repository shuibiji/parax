/**
 * @fileoverview 构建设计系统产物的读写规则
 */

// 设计系统规则的使用模式
type DesignSystemPolicyMode = "consultation" | "consumer" | "review" | "html";

// 写进标题行和 Decisions Log 表格的输入值要求
const DECISION_INPUT_RULE = `Keep \`project\` and the three \`decision\` values on one line each, use a real
\`YYYY-MM-DD\` date, and keep \`|\` out of the decision and rationale; they become the title line and a
Decisions Log table row.`;

/**
 * 生成设计阶段的设计系统产物规则
 *
 * 由 design-consultation design-html design-review design-shotgun 和 review Skills 消费
 * @param rawMode 设计系统规则的使用模式
 * @returns 当前模式对应的设计系统产物规则
 */
export function genDesignSystemPolicy(rawMode?: string): string {
    if (
        rawMode !== "consultation"
        && rawMode !== "consumer"
        && rawMode !== "review"
        && rawMode !== "html"
    ) {
        throw new Error(`DESIGN_SYSTEM_POLICY requires consultation, consumer, review, or html — got ${rawMode ?? "(none)"}`);
    }
    const mode: DesignSystemPolicyMode = rawMode;
    let writePolicy: string;
    if (mode === "consultation") {
        writePolicy = `At final publication, start from the validated \`system check\` result and the selected
Plan's strict snapshot when applicable. Merge every still-valid section body with the confirmed
proposal and actual approved-image values. Stage one temporary JSON object with exactly these fields in order:
\`project\`, \`product_context\`, \`aesthetic_direction\`, \`typography\`, \`color\`, \`spacing\`,
\`layout\`, \`motion\`, and \`decision\`. The nested \`decision\` has only \`date\`, \`decision\`, and
\`rationale\`. ${DECISION_INPUT_RULE} Record only confirmed design choices and their rationale in \`decision\`.
Keep confirmation and publication progress in the conversation, outside the document.
Section values are semantic bodies, without formal headings. TypeScript renders the
fixed Markdown structure, preserves every existing Decisions Log row in order, and appends the
approved decision. Use a managed temporary input path, retained as \`DESIGN_SYSTEM_STAGED\` for root
output or \`DESIGN_PROPOSAL_INPUT\` for Plan output.

In root-output mode, render the complete candidate with the same semantic input:

\`\`\`bash
DESIGN_SYSTEM_STAGED="<managed-design-system-input.json>" \\
  bun "\${PARAX_ROOT}/bin/parax-design.ts" system render
\`\`\`

Require success and \`status:"preview"\`. Retain its complete content and exact target.
Present the returned \`content\` in full and verbatim; do not retype, shorten, or reconstruct it from
the proposal. Show the exact output target, confirmed decisions, and remaining constraints alongside
that unchanged preview. In Plan-output mode, show the complete merged semantic proposal, including the still-valid proposed
system and existing Decisions Log rows, plus the confirmed visual direction when applicable.
Obtain one final document confirmation before creating a Plan revision or writing root DESIGN.md.
Reuse previously confirmed choices. If changes are requested, revise and show the complete result;
retain the successful image, approval, and Taste while waiting. Do not publish an unconfirmed document.

**Root output:** use exactly one approval mode and the same semantic input that produced the approved preview:

\`\`\`bash
DESIGN_SYSTEM_STAGED="<same-managed-design-system-input.json>" \\
DESIGN_APPROVAL_RUN_DIR="<exact-approved-design-directory>" \\
bun "\${PARAX_ROOT}/bin/parax-design.ts" system write
\`\`\`

For confirmed text-only output, replace the approval-directory variable with
\`DESIGN_SYSTEM_TEXT_APPROVED=true\`. After confirmed write success, run \`parax-design.ts system check\`
and compare its canonical target and complete content with the preview. An invalid existing file,
failed writer, or mismatched readback stops publication at the actual error.

**Plan output:** publish only the exact selected \`PLAN_FILE\`. Prepare after final confirmation:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-plan.ts" prepare-revision "$PLAN_FILE" || exit $?
\`\`\`

Retain the returned exact \`PLAN_TEMP\`, then execute:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$PLAN_TEMP" || exit $?
bun "\${PARAX_ROOT}/bin/parax-plan.ts" replace-design-proposal "$PLAN_TEMP" "$DESIGN_PROPOSAL_INPUT" || exit $?
bun "\${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$PLAN_TEMP" || exit $?
\`\`\`

Compare \`proposedDesign\` with the complete confirmed proposal and ordered decision history. The
writer owns the unique Proposed DESIGN.md node and its four-tilde Markdown fence. Only when this
round obtained a valid image approval, stage nonempty semantic text at the managed
\`DESIGN_DIRECTION_INPUT\`: exact approved
directory and PNG, confirmed feedback, specific typography/color/spacing values, and all still-valid
direction constraints. Do not include an outer Plan heading. Then execute:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-plan.ts" replace-design-direction "$PLAN_TEMP" "$DESIGN_DIRECTION_INPUT" || exit $?
bun "\${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$PLAN_TEMP" || exit $?
\`\`\`

Compare \`approvedDesignDirection\` with the same image and confirmed constraints. The text-only path
preserves the existing image-direction node and creates no new visual approval. A content mismatch
stops before publishing. Once all applicable readbacks match:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-plan.ts" publish-revision "$PLAN_FILE" "$PLAN_TEMP" || exit $?
bun "\${PARAX_ROOT}/bin/parax-plan.ts" read-published "$PLAN_FILE" || exit $?
\`\`\`

Verify the published path, complete proposed system, and applicable direction, then clear consumed
temporary inputs. Plan output leaves root DESIGN.md unchanged. Retain every confirmed successful
step on failure. When only a reader is unfinished, finish it instead of replaying the writer; when a
write result is unconfirmed, check it with the existing reader first and do not repeat publication
automatically.`;
    } else if (mode === "html" || mode === "review") {
        writePolicy = `${mode === "html"
            ? "At Save, offer Create / Skip only when root DESIGN.md is absent. An existing system constrains this page: end this optional export stage without preparing an update. Continue with the staging steps below only after the user selects Create for a missing root file."
            : "At Phase 2, offer to export the system inferred from the actual pages. Acceptance starts a complete proposal, not permission to overwrite an existing file. For an existing system, show the exact proposed changes and the complete diff."}
Stage a semantic JSON input with exactly \`project\`, \`product_context\`, \`aesthetic_direction\`,
\`typography\`, \`color\`, \`spacing\`, \`layout\`, \`motion\`, and \`decision\`.
The decision contains \`date\`, \`decision\`, and \`rationale\`. ${DECISION_INPUT_RULE} Values are section bodies, not
formal headings. Keep every still-valid choice; the writer preserves and appends Decisions Log rows.

\`\`\`bash
DESIGN_SYSTEM_STAGED="<managed-system-input.json>" bun "\${PARAX_ROOT}/bin/parax-design.ts" system render
\`\`\`

Show its complete returned \`content\` and exact target, then obtain final document confirmation.
If the user requests changes, revise and show the full preview again. Publish that same input:

\`\`\`bash
DESIGN_SYSTEM_STAGED="<same-managed-system-input.json>" DESIGN_SYSTEM_TEXT_APPROVED=true \\
bun "\${PARAX_ROOT}/bin/parax-design.ts" system write || exit $?
bun "\${PARAX_ROOT}/bin/parax-design.ts" system check
\`\`\`

Require successful writes and exact complete-content readback against the approved preview.
This text confirmation does not create an image approval. Skip leaves root DESIGN.md unchanged.
On failure, stop at the actual error and keep the steps that already succeeded. When the write
succeeded and only the readback is unfinished, run only \`system check\`; when the write result is
unconfirmed, check it with \`system check\` first and do not repeat the write automatically.`;
    } else {
        writePolicy = `This workflow is a consumer. Do not create or overwrite root \`DESIGN.md\`.`;
    }

    return `## Design System Artifact Policy

${mode === "consultation" ? "Use the project-root result already obtained during intake through this parser:" : "Check the project-root artifact through the production parser:"}

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-design.ts" system check
\`\`\`

Exit zero with \`status:"missing"\` is the optional no-data state. Exit zero with
\`status:"canonical"\` returns the validated \`project\`, complete \`content\`, and all eight
fixed \`sections\`. Any nonzero result means an existing candidate is malformed or unreadable: stop instead
of treating it as absent. Do not read root \`DESIGN.md\` directly.

When a Plan is selected, use \`PLAN_SNAPSHOT.proposedDesign\` and
\`PLAN_SNAPSHOT.approvedDesignDirection\` from the shared one-call parser. \`null\` means that exact
source is absent. Do not reopen the durable Plan or call separate section readers because that could
mix concurrent Plan versions.

The fixed machine structure is \`Product Context\`, \`Aesthetic Direction\`, \`Typography\`,
\`Color\`, \`Spacing\`, \`Layout\`, \`Motion\`, and \`Decisions Log\` in that order. Semantic body
text follows the user's language. Use the root system and selected Plan as context for the current
task, and apply the user's confirmed design choices.

${writePolicy}`;
}
