/**
 * @fileoverview 构建设计系统产物的读写规则
 */

// 设计系统规则的使用模式
type DesignSystemPolicyMode = "consultation" | "consumer" | "review" | "html";

// 三种写入模式共用的语义输入格式
const SYSTEM_INPUT_RULE = `Stage one temporary JSON object with exactly these fields:
\`project\`, \`product_context\`, \`aesthetic_direction\`, \`typography\`, \`color\`, \`spacing\`,
\`layout\`, \`motion\`, and \`decision\`. The nested \`decision\` object requires exactly \`date\`, \`decision\`,
and \`rationale\`. Keep \`project\` and the three \`decision\` values on one line each, use a real
\`YYYY-MM-DD\` date, and keep \`|\` out of the decision and rationale; they become the title line and a
Decisions Log table row. Section values are semantic bodies, without formal headings. TypeScript renders the
fixed Markdown structure, preserves every existing Decisions Log row in order, and appends the approved decision.`;

// 根文件发布后用预览中的路径和全文核对实际结果
const ROOT_READBACK = `Require \`status:"canonical"\` and compare its \`target\` and complete \`content\` with the approved preview.
If only readback is unfinished or the root write is unconfirmed, use \`system check\` without replaying the write.`;

/**
 * 生成设计阶段的设计系统产物规则
 *
 * 供设计、实现、评审和 QA 入口按各自模式读取或更新项目设计规范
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
    const check = 'bun "${PARAX_ROOT}/bin/parax-design.ts" system check';
    let writePolicy: string;
    if (mode === "consultation") {
        writePolicy = `For root output, start from the validated \`system check\` result. For Plan output, start from
the selected Plan's proposal. Keep confirmed choices and any rationale or constraints that still apply.
Use typography, color and spacing taken from an image only when the final proposal adopts that approved image and the values are verified or user-confirmed. Label estimates as suggested defaults; honor explicit final choices.
Use other available design context for relevant constraints.
${SYSTEM_INPUT_RULE}
Use a managed temporary input path, retained as \`DESIGN_SYSTEM_STAGED\` for root output or
\`DESIGN_PROPOSAL_INPUT\` for Plan output. Keep publication progress outside the document.

In root-output mode, render the complete candidate with the same semantic input:

\`\`\`bash
DESIGN_SYSTEM_STAGED="<managed-design-system-input.json>" \\
  bun "\${PARAX_ROOT}/bin/parax-design.ts" system render
\`\`\`

Require \`status:"preview"\`. Show its exact target and complete returned \`content\` verbatim,
with the confirmed decisions and remaining constraints alongside. For Plan output, show the exact \`PLAN_FILE\`
and the complete merged proposal, including the ordered Decisions Log from that Plan's \`proposedDesign\`
(if present) and this round's decision. Show the new image direction only if the final proposal adopts that approval;
otherwise show that the existing \`approvedDesignDirection\` stays unchanged.
Alongside either preview, point out any defaults in the candidate that the user has not explicitly confirmed.
Obtain one final document confirmation before creating a Plan revision or writing root DESIGN.md.
Reuse previously confirmed choices. If the user requests changes to root output, update the input,
run \`system render\` again, and show its exact target and complete returned content verbatim.
For Plan changes, apply any proposal edits to the existing JSON file at \`DESIGN_PROPOSAL_INPUT\` before showing the revised preview.
Show the selected path, the complete proposal based on that input, and the updated or unchanged direction.
Ask for final confirmation on the revised preview. Retain the successful image, approval, and Taste.
If the user declines publication, do not write.

**Root output:** use exactly one approval mode and the same semantic input that produced the approved preview:

\`\`\`bash
DESIGN_SYSTEM_STAGED="<same-managed-design-system-input.json>" \\
DESIGN_APPROVAL_RUN_DIR="<exact-approved-design-directory>" \\
bun "\${PARAX_ROOT}/bin/parax-design.ts" system write
\`\`\`

For confirmed text-only or HTML fallback output, replace the approval-directory variable with
\`DESIGN_SYSTEM_TEXT_APPROVED=true\`. The writer returns \`changed\` and \`approvalMode\`.
Use that write receipt, then independently check the delivered document against the confirmed preview:

\`\`\`bash
${check}
\`\`\`

${ROOT_READBACK} A failure or mismatch leaves publication unverified; retain the confirmed choices.

**Plan output:** publish only the exact selected \`PLAN_FILE\`. Prepare after final confirmation:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-plan.ts" prepare-revision "$PLAN_FILE" || exit $?
\`\`\`

Retain the returned exact \`PLAN_TEMP\`, then update its proposal:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-plan.ts" replace-design-proposal "$PLAN_TEMP" "$DESIGN_PROPOSAL_INPUT" || exit $?
\`\`\`

Only when the final proposal adopts a valid image approval, stage nonempty semantic text at the managed
\`DESIGN_DIRECTION_INPUT\`: exact approved directory and PNG, confirmed feedback, specific
typography/color/spacing values, and still-valid direction constraints. Omit the outer Plan heading.
Run this step only for that image approval:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-plan.ts" replace-design-direction "$PLAN_TEMP" "$DESIGN_DIRECTION_INPUT" || exit $?
\`\`\`

The text-only and HTML fallback paths preserve the existing image-direction node and create no new visual approval.
After all applicable writes, read the draft once:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$PLAN_TEMP" || exit $?
\`\`\`

Compare \`proposedDesign\` with the complete confirmed proposal and its ordered history. Compare
\`approvedDesignDirection\` with the confirmed direction or the original Plan value (including \`null\`)
on the text-only and HTML fallback paths. Publish only after both match:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-plan.ts" publish-revision "$PLAN_FILE" "$PLAN_TEMP" || exit $?
bun "\${PARAX_ROOT}/bin/parax-plan.ts" read-published "$PLAN_FILE" || exit $?
\`\`\`

Verify the published path and both nodes against the confirmed result, then clear consumed temporary inputs.
Plan output leaves root DESIGN.md unchanged. On failure, report the error and retain completed steps.
If the proposal succeeded and the image direction is unfinished, finish only the direction.
If a node write is unconfirmed, read the draft; if publication is unconfirmed, read the selected published Plan.
If only a read is unfinished, finish that read; do not repeat a write automatically.`;
    } else if (mode === "html" || mode === "review") {
        writePolicy = `${mode === "html"
            ? "At Save, offer Create / Skip only when root DESIGN.md is absent. An existing system constrains the page; skip export. Only Create proceeds with values extracted from the approved page."
            : "At Phase 2, extract the system from the actual pages. If the initial system check failed, skip the export offer and continue the page audit and report. With `missing` or `canonical`, offer to export the inferred system. If declined, continue the audit. Acceptance starts a proposal, not permission to write."}
Keep every still-valid choice. ${SYSTEM_INPUT_RULE}

\`\`\`bash
DESIGN_SYSTEM_STAGED="<managed-system-input.json>" bun "\${PARAX_ROOT}/bin/parax-design.ts" system render
\`\`\`

Require \`status:"preview"\`. Show the exact \`target\` and complete returned \`content\` verbatim.${mode === "review" ? " For an existing system, include the complete diff between its canonical content and this rendered preview." : ""}
If the user requests changes, render and present the revised result in the same way. If the user declines publication at this point, skip the export and continue with page delivery (HTML) or the audit and report (Review).
If the user confirms the preview, publish that same input:

\`\`\`bash
DESIGN_SYSTEM_STAGED="<same-managed-system-input.json>" DESIGN_SYSTEM_TEXT_APPROVED=true \\
bun "\${PARAX_ROOT}/bin/parax-design.ts" system write || exit $?
${check}
\`\`\`

${ROOT_READBACK} Text confirmation creates no image approval. On export failure or mismatch,
report the error, keep the page or report and continue its independent delivery.`;
    } else {
        writePolicy = `This workflow is a consumer. Do not create or overwrite root \`DESIGN.md\`.
For a visual brief, follow the root system's style constraints. If it is missing, explore different
directions within the user's constraints and those of any selected Plan.
For a frontend design check, judge changes against the root system. Do not flag a pattern it endorses
as a design deviation. If the root system is missing, review the changes against general design principles.`;
    }

    const readPolicy = mode === "consultation"
        ? "Use the root `system check` result already obtained during intake."
        : `${mode === "consumer"
            ? "Read the root design system when the current step calls for it, including for visual briefs, UI planning or implementation, visual QA, and frontend design checks. Skip this read in code review for changes with no visual impact unless the step explicitly requires it."
            : "At setup, read the project-root design system:"}

\`\`\`bash
${check}
\`\`\``;
    return `## Design System Artifact Policy

${readPolicy}

Exit zero with \`status:"missing"\` is the optional no-data state. Exit zero with
\`status:"canonical"\` returns the validated \`project\`, complete \`content\`, and all eight
fixed \`sections\`. A failed read does not mean missing. Report the actual error, leave the root file
untouched, and continue work that does not need it. Do not read root \`DESIGN.md\` directly.

When a Plan is selected, use \`PLAN_SNAPSHOT.proposedDesign\` and \`PLAN_SNAPSHOT.approvedDesignDirection\`
from the shared snapshot. A \`null\` field is absent. If a required Plan read fails, stop the work
that depends on that Plan; do not switch targets or reopen the Plan for separate section reads.

The fixed machine structure is \`Product Context\`, \`Aesthetic Direction\`, \`Typography\`,
\`Color\`, \`Spacing\`, \`Layout\`, \`Motion\`, and \`Decisions Log\` in that order. Semantic body
text follows the user's language. Use the available root system and selected Plan as context,
and apply the user's confirmed design choices.

${writePolicy}`;
}
