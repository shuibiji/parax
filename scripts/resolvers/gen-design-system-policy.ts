/**
 * @fileoverview 构建设计系统产物的读写规则
 */

// 设计系统规则的使用模式
export type DesignSystemPolicyMode = "consultation" | "consumer" | "review";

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
    ) {
        throw new Error(`DESIGN_SYSTEM_POLICY requires consultation, consumer, or review — got ${rawMode ?? "(none)"}`);
    }
    const mode: DesignSystemPolicyMode = rawMode;
    let writePolicy: string;
    if (mode === "consultation") {
        writePolicy = `At final publication, start from the validated \`system check\` result and the selected
Plan's strict snapshot when applicable. Merge every still-valid section body with the confirmed
proposal and actual approved-image values. Stage one temporary JSON object with exactly these fields in order:
\`project\`, \`product_context\`, \`aesthetic_direction\`, \`typography\`, \`color\`, \`spacing\`,
\`layout\`, \`motion\`, and \`decision\`. The nested \`decision\` has only \`date\`, \`decision\`, and
\`rationale\`. Record only confirmed design choices and their rationale in \`decision\`.
Keep confirmation and publication progress in the conversation, outside the document.
Section values are semantic bodies, without formal headings. TypeScript renders the
fixed Markdown structure, preserves every existing Decisions Log row in order, and appends the
approved decision. Use a managed temporary input path, retained as \`DESIGN_SYSTEM_STAGED\` for root
output or \`DESIGN_PROPOSAL_INPUT\` for Plan output.

In root-output mode, render the complete candidate with the same semantic input:

\`\`\`bash
DESIGN_SYSTEM_STAGED="<managed-design-system-input.json>" \\
  bun \${PARAX_ROOT}/bin/parax-design.ts system render
\`\`\`

Require success and \`status:"preview"\`. Retain its full content, target, digest, and base_digest.
Present the returned \`content\` in full and verbatim; do not retype, shorten, or reconstruct it from
the proposal. Show the exact output target, confirmed decisions, and remaining constraints alongside
that unchanged preview. In Plan-output mode, show the complete merged semantic proposal, including the still-valid proposed
system and existing Decisions Log rows, plus the confirmed visual direction when applicable.
Obtain one final document confirmation before creating a Plan revision or writing root DESIGN.md.
Reuse previously confirmed choices. If changes are requested, revise and show the complete result;
retain the successful image, approval, and Taste while waiting. Do not publish an unconfirmed document.

**Root output:** use the confirmed preview's actual \`base_digest\` as
\`DESIGN_SYSTEM_EXPECTED_DIGEST\` when the file exists; omit it only for the confirmed missing-file
case. Use exactly one approval mode and the same semantic input that produced the approved preview:

\`\`\`bash
DESIGN_SYSTEM_STAGED="<same-managed-design-system-input.json>" \\
DESIGN_APPROVAL_RUN_DIR="<exact-approved-design-directory>" \\
DESIGN_SYSTEM_EXPECTED_DIGEST="<confirmed-preview-base_digest>" \\
bun \${PARAX_ROOT}/bin/parax-design.ts system write
\`\`\`

For confirmed text-only output, replace the approval-directory variable with
\`DESIGN_SYSTEM_TEXT_APPROVED=true\`. After confirmed write success, run \`parax-design.ts system check\`
and compare its canonical target, digest, and complete content with the preview. A changed base,
invalid existing file, failed writer, or mismatched readback stops publication at the actual error.
Do not choose a fresh digest and replay the old confirmation.

**Plan output:** publish only the exact selected \`PLAN_FILE\`. Prepare after final confirmation:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-plan.ts prepare-revision "$PLAN_FILE" || exit $?
\`\`\`

Retain the returned exact \`PLAN_TEMP\`, then execute:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP" || exit $?
bun \${PARAX_ROOT}/bin/parax-plan.ts replace-design-proposal "$PLAN_TEMP" "$DESIGN_PROPOSAL_INPUT" || exit $?
bun \${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP" || exit $?
\`\`\`

Compare \`proposedDesign\` with the complete confirmed proposal and ordered decision history. The
writer owns the unique Proposed DESIGN.md node and its four-tilde Markdown fence. For the visual
path only, stage nonempty semantic text at the managed \`DESIGN_DIRECTION_INPUT\`: exact approved
directory and PNG, confirmed feedback, specific typography/color/spacing values, and all still-valid
direction constraints. Do not include an outer Plan heading. Then execute:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-plan.ts replace-design-direction "$PLAN_TEMP" "$DESIGN_DIRECTION_INPUT" || exit $?
bun \${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP" || exit $?
\`\`\`

Compare \`approvedDesignDirection\` with the same image and confirmed constraints. The text-only path
preserves the existing image-direction node and creates no new visual approval. A content mismatch
stops before publishing. Once all applicable readbacks match:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-plan.ts publish-revision "$PLAN_FILE" "$PLAN_TEMP" || exit $?
bun \${PARAX_ROOT}/bin/parax-plan.ts read-published "$PLAN_FILE" || exit $?
\`\`\`

Verify the published path, complete proposed system, and applicable direction, then clear consumed
temporary inputs. Plan output leaves root DESIGN.md unchanged. Retain every confirmed successful
step on failure. When only a reader is unfinished, finish it instead of replaying the writer; an
unconfirmed write result is not authority to repeat publication.`;
    } else if (mode === "review") {
        writePolicy = `A review may stage a structured semantic system update, but it must not overwrite root \`DESIGN.md\`.
Show the exact rendered diff, obtain approval, and apply it only with \`parax-design.ts system write\` bound
to an approved consultation or plan-review run. If no such approval exists, leave the proposal in
the review report.`;
    } else {
        writePolicy = `This workflow is a consumer. Do not create or overwrite root \`DESIGN.md\`.`;
    }

    return `## Design System Artifact Policy

${mode === "consultation" ? "Use the project-root result already obtained during intake through this parser:" : "Check the project-root artifact through the production parser:"}

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-design.ts system check
\`\`\`

Exit zero with \`status:"missing"\` is the optional no-data state. Exit zero with
\`status:"canonical"\` returns the validated \`digest\`, \`project\`, complete \`content\`, and all eight
fixed \`sections\`. Any nonzero result means an existing candidate is malformed or unreadable: stop instead
of treating it as absent. Do not read root \`DESIGN.md\` directly.

When a Plan is selected, use \`PLAN_SNAPSHOT.proposedDesign\` and
\`PLAN_SNAPSHOT.approvedDesignDirection\` from the shared one-call parser. \`null\` means that exact
source is absent. Do not reopen the durable Plan or call separate section readers because that could
mix concurrent Plan versions.

The fixed machine structure is \`Product Context\`, \`Aesthetic Direction\`, \`Typography\`,
\`Color\`, \`Spacing\`, \`Layout\`, \`Motion\`, and \`Decisions Log\` in that order. Semantic body
text follows the user's language. Root and Plan sources may match, differ, or be independently
absent. A conflict requires an explicit source decision; never choose the newest file or silently
overwrite either source. ${mode === "consultation" ? "Replacing root `DESIGN.md` binds the confirmed preview to its `base_digest`." : "Replacing root `DESIGN.md` requires the exact current SHA-256 digest\nreturned by `system check`."}

${writePolicy}`;
}
