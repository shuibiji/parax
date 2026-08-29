/**
 * @fileoverview 构建项目计划的发现与选择规则
 */

// 找不到计划时各模式采用的动作
const NO_PLAN_ACTIONS = {
    required: "`NO_PLAN` → go to the Prerequisite Skill Offer; this stage requires a plan.",
    choose: "`NO_PLAN` → continue to the consumer's explicit no-plan mode fork; do not assume a mode.",
    standalone: "`NO_PLAN` → continue in standalone mode; no plan-scoped checks apply.",
    skip: "`NO_PLAN` → skip this plan-file report; the run remains valid without a plan.",
} as const;

// 计划选择模式
export type PlanSelectionMode = keyof typeof NO_PLAN_ACTIONS;

/**
 * 生成计划发现阶段的选择规则
 *
 * 由 plan-case ship codex qa qa-only autoplan plan-review review plan-eng-review
 * plan-design-review 和 implement Skills 消费
 * @param mode 找不到计划时采用的模式
 * @returns 项目计划发现与选择规则
 */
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

Read and validate the exact selected path through one production parser call before using any
semantic content:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-plan-artifact.ts snapshot-durable "<selected-plan>"
\`\`\`

Replace \`<selected-plan>\` with the exact active, located, or user-selected path. A non-zero exit
means the persisted Plan is outside the canonical directory or violates its fixed nodes, owned-node
body grammar, or byte contract. STOP and report the parser error; never infer missing content or let
malformed nodes influence this workflow.

Exit 0 returns one canonical JSON object with fields in this order: \`planPath\`, \`sha256\`, \`body\`,
\`planBase\`, \`failureModes\`, \`implementationTasks\`, \`decisionAuditTrail\`, \`caseReport\`,
\`designEvidence\`, \`proposedDesign\`, and \`approvedDesignDirection\`. Retain that complete object as
\`PLAN_SNAPSHOT\`, set \`PLAN_FILE\` from its exact \`planPath\`, and use only its \`body\` and typed
fields for this run. A nullable field is absent, not malformed. A workflow that will write the Plan
also retains \`PLAN_SHA256\` from \`sha256\` as its write baseline; read-only workflows do not poll or
recheck it. Do not reopen the durable file or call a second node parser.

Confirm that the parsed Plan's stated goal matches the current request or work. A filename, branch hint,
timestamp, or mtime is not proof of relevance. On a mismatch,
do not switch silently: ask for the intended exact plan in an interactive session, or report
BLOCKED in a spawned or headless session.`;
}
