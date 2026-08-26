/**
 * @fileoverview 构建设计图片运行审批和对比页面流程
 */

import type {BuildContext} from "./index.ts";

// 设计运行流程支持的模式
export type DesignRuntimeMode = "plan-review" | "consultation" | "shotgun";

/**
 * 生成当前宿主的图片生成说明
 * @param ctx 构建上下文
 * @returns 图片生成说明
 */
function imagegenInstructions(ctx: BuildContext): string {
    return (ctx.hostName ?? "claude") === "codex"
        ? `Use the current Codex host's built-in \`$imagegen\` skill. Do not launch another Codex
session from this host. Save the result inside the current design run and report its exact absolute
path.`
        : `Write the complete image brief to a file, then feed that file to
\`bun \${PARAX_ROOT}/bin/parax-codex.ts imagegen "<absolute-design-run-dir>"\` on stdin.
This subcommand uses Codex's built-in \`$imagegen\` skill and accepts only its unique
\`PARAX_IMAGE_SAVED=<absolute-path>\` result marker. It does not use the review-second-voice switch.`;
}

/**
 * 生成设计运行创建命令
 * @param mode 设计运行模式
 * @returns 运行创建命令
 */
function createCommand(mode: DesignRuntimeMode): string {
    if (mode === "plan-review") {
        return `DESIGN_SCREEN="<screen-or-coherent-screen-set>" \\
DESIGN_BRANCH="<frozen-branch>" \\
DESIGN_PLAN="<selected-plan-basename>" \\
DESIGN_RUN_ID="<unique-image-run-id>" \\
  bun \${PARAX_ROOT}/bin/parax-design.ts run create`;
    }
    return `DESIGN_SCREEN="<screen-or-coherent-screen-set>" \\
DESIGN_BRANCH="<frozen-branch>" \\
DESIGN_KIND="${mode}" \\
DESIGN_INPUT_TYPE="<approved-run|image|prototype|description>" \\
DESIGN_INPUT_VALUE="<exact-input-identity>" \\
DESIGN_RUN_ID="<unique-image-run-id>" \\
  bun \${PARAX_ROOT}/bin/parax-design.ts run create`;
}

/**
 * 生成设计方案批准命令
 * @param mode 设计运行模式
 * @returns 方案批准命令
 */
function approvalCommand(mode: DesignRuntimeMode): string {
    const taste = mode === "plan-review" ? "" : `DESIGN_TASTE_EVIDENCE='<complete fonts/colors/layouts/aesthetics JSON>' \\
`;
    return `DESIGN_RUN_DIR="<run-dir>" \\
DESIGN_APPROVED_LABEL="<A|B|C>" \\
DESIGN_DIRECTION="<confirmed-feedback-summary>" \\
${taste}bun \${PARAX_ROOT}/bin/parax-design.ts run approve`;
}

/**
 * 生成设计生产阶段的共享图片运行流程
 *
 * 由 design-consultation design-shotgun 和 plan-design-review Skills 消费
 * @param ctx 构建上下文
 * @param rawMode 设计运行模式
 * @returns 图片生成导入对比和批准规则
 */
export function genDesignRuntime(ctx: BuildContext, rawMode?: string): string {
    if (rawMode !== "plan-review" && rawMode !== "consultation" && rawMode !== "shotgun") {
        throw new Error(`DESIGN_RUNTIME requires plan-review, consultation, or shotgun — got ${rawMode ?? "(none)"}`);
    }
    const mode: DesignRuntimeMode = rawMode;
    const binding = mode === "plan-review" ? "plan-bound" : mode;
    const taste = mode === "plan-review" ? "" : `
For approval, provide all four taste dimensions as structured JSON. Record only explicit approved
and rejected evidence; a non-selected variant is not automatically rejected. The approval command
validates the evidence before writing \`approved.json\`, then updates the project taste profile from
the exact approved ${mode} run. Read later taste through
\`bun \${PARAX_ROOT}/bin/parax-design.ts taste show\`; never raw-read \`taste-profile.json\`.
`;
    return `## Design Runtime

${imagegenInstructions(ctx)}

Create each ${binding} image run through the shared artifact runtime:

\`\`\`bash
${createCommand(mode)}
\`\`\`

The JSON result is the only source for the run directory and normalized run ID. For every imagegen
result, import the exact returned path and current-host inspection through the same runtime:

\`\`\`bash
DESIGN_RUN_DIR="<run-dir-from-create>" \\
DESIGN_LABEL="<A|B|C>" \\
DESIGN_IMAGE_PATH="<exact-imagegen-result-path>" \\
DESIGN_INSPECTION_STATUS="<pass|fail|unchecked>" \\
DESIGN_INSPECTION_ISSUES="<concrete-problems-or-empty>" \\
  bun \${PARAX_ROOT}/bin/parax-design.ts image import
\`\`\`

For every returned path, pass it to the shared design artifact runtime. Never choose an image by
mtime, rename unrelated bytes to PNG, call an OpenAI HTTP API, read \`OPENAI_API_KEY\`, or name a
provider image model. Generate variants sequentially within one run.

Inspect each generated image with the current host model and record exactly one visual result:
\`pass | fail | unchecked\`. A failed image carries concrete problems into regeneration. If this
host cannot inspect images, use \`unchecked\`; never turn missing inspection into a pass.

Publish the self-contained comparison board through the shared artifact runtime. First render it
from the imported variants, then pass only that JSON result into the daemon publication command:

\`\`\`bash
DESIGN_RUN_DIR="<run-dir>" DESIGN_TITLE="<comparison-title>" \\
bun \${PARAX_ROOT}/bin/parax-design.ts board render
DESIGN_HTML="<html-from-render>" \\
DESIGN_RUN_ID="<run-id-from-render>" \\
DESIGN_REVISION="<revision-from-render>" \\
DESIGN_LABELS="<comma-separated-labels-from-render>" \\
DESIGN_CAPABILITY_TOKEN="<capability-token-from-render>" \\
bun \${PARAX_ROOT}/bin/parax-design.ts board publish
\`\`\`

The design daemon binds only to \`127.0.0.1\` on a random port. Its browser endpoints collect
ratings, comments, regenerate/remix requests, and Submit feedback; browser input never executes
commands. Every publish returns a board URL, capability token, and revision. Feedback from an older
revision is rejected.
${taste}
After confirming the submitted feedback summary, persist the approved imported variant through the
shared runtime instead of writing \`approved.json\` by hand:

\`\`\`bash
${approvalCommand(mode)}
\`\`\`

If image generation is unavailable, record \`visual_status:"unavailable"\` and complete every
applicable text pass. If inspection is unavailable, record \`visual_status:"unchecked"\`. Neither
path creates a fake image approval.`;
}
