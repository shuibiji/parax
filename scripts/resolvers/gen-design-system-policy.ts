/**
 * @fileoverview 构建设计系统产物的读写规则
 */

// 设计系统规则的使用模式
export type DesignSystemPolicyMode = "consultation" | "plan-review" | "consumer" | "review";

/**
 * 生成设计阶段的设计系统产物规则
 *
 * 由 design-consultation design-html design-review design-shotgun plan-design-review 和 review Skills 消费
 * @param rawMode 设计系统规则的使用模式
 * @returns 当前模式对应的设计系统产物规则
 */
export function genDesignSystemPolicy(rawMode?: string): string {
    if (
        rawMode !== "consultation"
        && rawMode !== "plan-review"
        && rawMode !== "consumer"
        && rawMode !== "review"
    ) {
        throw new Error(`DESIGN_SYSTEM_POLICY requires consultation, plan-review, consumer, or review — got ${rawMode ?? "(none)"}`);
    }
    const mode: DesignSystemPolicyMode = rawMode;
    let writePolicy: string;
    if (mode === "consultation") {
        writePolicy = `Outside Plan mode, when a canonical DESIGN.md already exists, start from the complete current
canonical DESIGN.md. Preserve every existing Decisions Log row in order and append a new decision row for the
approved change; do not rebuild the file from only the latest run. Stage the complete canonical system and
write it only after the user approves the exact consultation run. The production CLI resolves local or shared
storage from the project settings:

\`\`\`bash
DESIGN_SYSTEM_STAGED="<staged-design-system.md>" \\
DESIGN_APPROVAL_RUN_DIR="<approved-consultation-run-dir>" \\
bun \${PARAX_ROOT}/bin/parax-design.ts system write
\`\`\`

In Plan mode, never write the configured \`DESIGN.md\`. Stage the canonical system and confirmed direction,
then update only the frozen Plan through:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-plan-artifact.ts design-proposal-replace "$PLAN_FILE" "<staged-design-system.md>"
bun \${PARAX_ROOT}/bin/parax-plan-artifact.ts design-direction-replace "$PLAN_FILE" "<staged-direction.md>"
\`\`\``;
    } else if (mode === "review") {
        writePolicy = `A review may stage a proposed system update, but it must not overwrite the configured \`DESIGN.md\`.
Show the exact diff, obtain approval, and apply it only with \`parax-design.ts system write\` bound
to an approved consultation or plan-review run. If no such approval exists, leave the proposal in
the review report.`;
    } else {
        writePolicy = `This workflow is a consumer. Do not create or overwrite the configured \`DESIGN.md\`.`;
    }

    return `## Design System Artifact Policy

Check the configured artifact through the production parser. The CLI resolves local or shared storage:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-design.ts system check
\`\`\`

When a Plan is selected, read its sources through the Plan artifact CLI instead of parsing Markdown
by hand:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-plan-artifact.ts design-proposal-read "$PLAN_FILE"
bun \${PARAX_ROOT}/bin/parax-plan-artifact.ts design-direction-read "$PLAN_FILE"
\`\`\`

The fixed machine structure is \`Product Context\`, \`Aesthetic Direction\`, \`Typography\`,
\`Color\`, \`Spacing\`, \`Layout\`, \`Motion\`, and \`Decisions Log\` in that order. Semantic body
text follows the user's language. Configured and Plan sources may match, differ, or be independently
absent. A conflict requires an explicit source decision; never choose the newest file or silently
overwrite either source. Replacing the configured artifact requires the exact current SHA-256 digest reported by
the shared writer.

${writePolicy}`;
}
