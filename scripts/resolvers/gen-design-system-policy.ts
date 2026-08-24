export type DesignSystemPolicyMode = "consultation" | "plan-review" | "consumer" | "review";

export function genDesignSystemPolicy(rawMode?: string): string {
    if (rawMode !== "consultation" && rawMode !== "plan-review" && rawMode !== "consumer" && rawMode !== "review") {
        throw new Error(`DESIGN_SYSTEM_POLICY requires consultation, plan-review, consumer, or review — got ${rawMode ?? "(none)"}`);
    }
    const mode: DesignSystemPolicyMode = rawMode;
    const writePolicy = mode === "consultation"
        ? `In root mode, stage the complete canonical system and write it only after the user approves
the exact consultation run:

\`\`\`bash
DESIGN_SYSTEM_STAGED="<staged-design-system.md>" \\
DESIGN_APPROVAL_RUN_DIR="<approved-consultation-run-dir>" \\
DESIGN_SYSTEM_TARGET="<repository-root>/DESIGN.md" \\
bun \${PARAX_ROOT}/bin/parax-design.ts system write
\`\`\`

In Plan mode, never write root \`DESIGN.md\`. Stage the canonical system and confirmed direction,
then update only the frozen Plan through:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-plan-artifact.ts design-proposal-replace "$PLAN_FILE" "<staged-design-system.md>"
bun \${PARAX_ROOT}/bin/parax-plan-artifact.ts design-direction-replace "$PLAN_FILE" "<staged-direction.md>"
\`\`\``
        : mode === "review"
            ? `A review may stage a proposed system update, but it must not overwrite \`DESIGN.md\`.
Show the exact diff, obtain approval, and apply it only with \`parax-design.ts system write\` bound
to an approved consultation or plan-review run. If no such approval exists, leave the proposal in
the review report.`
            : `This workflow is a consumer. Do not create or overwrite root \`DESIGN.md\`.`;

    return `## Design System Artifact Policy

Check the root artifact through the production parser:

\`\`\`bash
DESIGN_SYSTEM_TARGET="<repository-root>/DESIGN.md" \\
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
text follows the user's language. Root and Plan sources may match, differ, or be independently
absent. A conflict requires an explicit source decision; never choose the newest file or silently
overwrite either source. A root replacement requires the exact current SHA-256 digest reported by
the shared writer.

${writePolicy}`;
}
