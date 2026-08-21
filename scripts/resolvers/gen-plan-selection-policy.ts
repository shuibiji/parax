/**
 * @fileoverview Shared project-plan discovery and selection instructions.
 *
 * Required planning stages stop at the prerequisite offer when no plan exists. Operational
 * skills continue standalone, while a standalone Codex report simply has nothing to update.
 */

const NO_PLAN_ACTIONS = {
    required: "`NO_PLAN` → go to the Prerequisite Skill Offer; this stage requires a plan.",
    choose: "`NO_PLAN` → continue to the consumer's explicit no-plan mode fork; do not assume a mode.",
    standalone: "`NO_PLAN` → continue in standalone mode; no plan-scoped checks apply.",
    skip: "`NO_PLAN` → skip this plan-file report; the run remains valid without a plan.",
} as const;

export type PlanSelectionMode = keyof typeof NO_PLAN_ACTIONS;

/** Render one selection policy with only the no-plan action varying by consumer. */
export function genPlanSelectionPolicy(mode: string | undefined): string {
    if (!mode || !Object.prototype.hasOwnProperty.call(NO_PLAN_ACTIONS, mode)) {
        throw new Error(`unknown plan selection mode "${mode ?? ""}"`);
    }
    const noPlan = NO_PLAN_ACTIONS[mode as PlanSelectionMode];

    return `**Select the exact project plan.** If this workflow already has an active plan path,
including one named by the user, keep that exact path and do not scan. If it cannot be read,
STOP and report the path; silently substituting another plan would act on the wrong requirement.
Otherwise run the shared project locator:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-plan-locate.ts
\`\`\`

Interpret its output once:
- ${noPlan}
- One \`PLAN: <path>\` → use that exact path. The branch segment in its filename is an origin
  hint, not ownership; a sole project plan may remain active after a branch switch.
- One or more \`CANDIDATE: <path>\` lines → no automatic choice is safe. Show every candidate
  and ask the user which exact plan applies; never select the first or newest candidate. In an
  interactive session use AskUserQuestion. In a spawned or headless session, report BLOCKED
  with the candidates so the parent or user can choose.

Read the selected plan in full and confirm that its stated goal matches the current request or
work. A filename, branch hint, timestamp, or mtime is not proof of relevance. On a mismatch,
do not switch silently: ask for the intended exact plan in an interactive session, or report
BLOCKED in a spawned or headless session.`;
}
