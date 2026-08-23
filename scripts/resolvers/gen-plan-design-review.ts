import type {BuildContext} from "./index.ts";

function runtimeInstructions(ctx: BuildContext): string {
    const imagegen = (ctx.hostName ?? "claude") === "codex"
        ? `Use the current Codex host's built-in \`$imagegen\` skill. Do not launch another Codex
session from this host. Save the result inside the current design run and report its exact absolute
path.`
        : `Write the complete image brief to a file, then feed that file to
\`bun \${PARAX_ROOT}/bin/parax-codex.ts imagegen "<absolute-design-run-dir>"\` on stdin.
This subcommand uses Codex's built-in \`$imagegen\` skill and accepts only its unique
\`PARAX_IMAGE_SAVED=<absolute-path>\` result marker. It does not use the review-second-voice switch.`;

    return `## Design Runtime

${imagegen}

Create each plan-bound image run through the shared artifact runtime:

\`\`\`bash
DESIGN_SCREEN="<screen-or-coherent-screen-set>" \\
DESIGN_BRANCH="<frozen-branch>" \\
DESIGN_PLAN="<selected-plan-basename>" \\
DESIGN_RUN_ID="<unique-image-run-id>" \\
  bun \${PARAX_ROOT}/bin/parax-design.ts run create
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
provider image model. Generate variants sequentially for this inline review.

Inspect each generated image with the current host model and record exactly one visual result:
\`pass | fail | unchecked\`. A failed image carries concrete problems into regeneration. If this
host cannot inspect images, use \`unchecked\`; never turn missing inspection into a pass.

Publish the self-contained comparison board through the shared artifact runtime. First render it from the imported variants, then pass only that JSON
result into the daemon publication command:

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

The design daemon binds only to
\`127.0.0.1\` on a random port. Its browser endpoints collect ratings, comments, regenerate/remix
requests, and Submit feedback; browser input never executes commands. Every publish returns a board
URL, capability token, and revision. Feedback from an older revision is rejected.

After confirming the submitted feedback summary, persist the approved imported variant through the
plan-bound runtime instead of writing \`approved.json\` by hand:

\`\`\`bash
DESIGN_RUN_DIR="<run-dir>" \\
DESIGN_APPROVED_LABEL="<A|B|C>" \\
DESIGN_DIRECTION="<confirmed-feedback-summary>" \\
bun \${PARAX_ROOT}/bin/parax-design.ts run approve
\`\`\`

If image generation is unavailable, set \`visual_status:"unavailable"\` and complete the seven
text review passes. If inspection is unavailable, set \`visual_status:"unchecked"\`. Neither path
creates a fake image approval.`;
}

function modeInstructions(): string {
    return `## Standalone and Autoplan Modes

**Standalone invocation:** run this skill's plan selection, UI-scope gate, artifact publication,
ledger write, report replacement, and ExitPlanMode gate in order.

**Autoplan Phase 2:** Autoplan has already frozen the exact plan path and performed intake. Skip this
skill's plan-selection offer, standalone ledger/report/dashboard/ExitPlanMode footer, and next-step
handoff. Run the same UI-scope analysis, design runtime, seven passes, plan-body edits, and task
emission. Autoplan owns the final ledger rows and task aggregation after Phase 4 approval. A no-UI
Phase 2 writes only its explicit skipped marker, never a design review record.`;
}

export function genPlanDesignReview(ctx: BuildContext, fragment?: string): string {
    if (fragment === "runtime") {
        return runtimeInstructions(ctx);
    }
    if (fragment === "mode") {
        return modeInstructions();
    }
    throw new Error(`PLAN_DESIGN_REVIEW requires runtime or mode — got ${fragment ?? "(none)"}`);
}
