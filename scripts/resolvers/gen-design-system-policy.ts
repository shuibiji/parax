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
        writePolicy = `Outside Plan mode, start from the validated \`system check\` result. If it is canonical,
use its complete section bodies as the semantic baseline and pass its \`digest\` as
\`DESIGN_SYSTEM_EXPECTED_DIGEST\`. If it is missing, create a new system without that variable.
Stage one temporary JSON object with exactly these fields in order:
\`project\`, \`product_context\`, \`aesthetic_direction\`, \`typography\`, \`color\`, \`spacing\`,
\`layout\`, \`motion\`, and \`decision\`. The nested \`decision\` object contains exactly \`date\`,
\`decision\`, and \`rationale\`. The seven section values are semantic bodies only: do not include
formal \`#\` or \`##\` headings. TypeScript renders the fixed Markdown structure, preserves every
existing Decisions Log row in order, and appends the approved decision. Write only after the user
approves the exact consultation result. For a visual consultation, bind the approved run:

\`\`\`bash
DESIGN_SYSTEM_STAGED="<design-system-input.json>" \\
DESIGN_APPROVAL_RUN_DIR="<approved-consultation-run-dir>" \\
DESIGN_SYSTEM_EXPECTED_DIGEST="<digest-from-system-check-when-canonical>" \\
bun \${PARAX_ROOT}/bin/parax-design.ts system write
\`\`\`

For an explicitly approved text-only consultation, do not fabricate a visual run:

\`\`\`bash
DESIGN_SYSTEM_STAGED="<design-system-input.json>" \\
DESIGN_SYSTEM_TEXT_APPROVED=true \\
DESIGN_SYSTEM_EXPECTED_DIGEST="<digest-from-system-check-when-canonical>" \\
bun \${PARAX_ROOT}/bin/parax-design.ts system write
\`\`\`

Use exactly one approval mode. Omit \`DESIGN_SYSTEM_EXPECTED_DIGEST\` only when \`system check\`
returned \`status:"missing"\`.

In Plan mode, never write root \`DESIGN.md\`. Stage the same semantic JSON input and the confirmed
direction body, then prepare one complete Plan revision. The Plan CLI renders the fixed design
system, preserves the existing proposed Decisions Log, updates only the staging Plan, validates it,
and publishes once:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-plan-artifact.ts revision-prepare "$PLAN_FILE" "$PLAN_SHA256" || exit $?
bun \${PARAX_ROOT}/bin/parax-plan-artifact.ts design-proposal-replace-staged "$PLAN_TEMP" "<design-system-input.json>" || exit $?
bun \${PARAX_ROOT}/bin/parax-plan-artifact.ts design-direction-replace-staged "$PLAN_TEMP" "<staged-direction.md>" || exit $?
bun \${PARAX_ROOT}/bin/parax-plan-artifact.ts check "$PLAN_TEMP" || exit $?
bun \${PARAX_ROOT}/bin/parax-plan-artifact.ts plan-replace "$PLAN_FILE" "$PLAN_TEMP" "$PLAN_BASE" || exit $?
\`\`\`

Use the exact \`PLAN_TEMP\` and \`PLAN_BASE\` paths printed by \`revision-prepare\`. A malformed
semantic input, section, or stale durable Plan leaves \`PLAN_FILE\` unchanged and preserves staging
for diagnosis.`;
    } else if (mode === "review") {
        writePolicy = `A review may stage a structured semantic system update, but it must not overwrite root \`DESIGN.md\`.
Show the exact rendered diff, obtain approval, and apply it only with \`parax-design.ts system write\` bound
to an approved consultation or plan-review run. If no such approval exists, leave the proposal in
the review report.`;
    } else {
        writePolicy = `This workflow is a consumer. Do not create or overwrite root \`DESIGN.md\`.`;
    }

    return `## Design System Artifact Policy

Check the project-root artifact through the production parser:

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
overwrite either source. Replacing root \`DESIGN.md\` requires the exact current SHA-256 digest
returned by \`system check\`.

${writePolicy}`;
}
