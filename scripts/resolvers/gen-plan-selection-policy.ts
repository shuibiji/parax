/**
 * @fileoverview 构建项目计划的确定性发现与选择规则
 */

// 找不到计划时各模式采用的动作
const NO_PLAN_ACTIONS = {
    required: "`NO_PLAN` → go to the Prerequisite Skill Offer; this stage requires a plan.",
    "plan-review": "`NO_PLAN` → STOP, report that standalone Plan Review requires one existing formal Plan, and recommend `/parax-plan`.",
    "plan-design-review": "`NO_PLAN` → STOP, report that standalone Plan Design Review requires one existing formal Plan, and recommend `/parax-plan`.",
    choose: "`NO_PLAN` → continue to the consumer's explicit no-plan mode fork; do not assume a mode.",
    explicit: "`NO_PLAN` → keep the approved images and skip Plan writeback.",
    standalone: "`NO_PLAN` → continue in standalone mode; no plan-scoped checks apply.",
    skip: "`NO_PLAN` → skip this plan-file report; the run remains valid without a plan.",
} as const;

// 计划选择模式
type PlanSelectionMode = keyof typeof NO_PLAN_ACTIONS;

/**
 * 生成计划消费阶段的确定性选择规则
 *
 * 供需要读取正式 Plan 的入口选定本轮使用的正式方案
 * @param mode 找不到计划时采用的模式
 * @returns 项目计划发现选择和严格读回规则
 */
export function genPlanSelectionPolicy(mode: string | undefined): string {
    if (!mode || !Object.prototype.hasOwnProperty.call(NO_PLAN_ACTIONS, mode)) {
        throw new Error(`unknown plan selection mode "${mode ?? ""}"`);
    }
    const noPlan = NO_PLAN_ACTIONS[mode as PlanSelectionMode];
    const finalUse = mode === "plan-review" || mode === "plan-design-review"
        ? "Pass the same exact\n`PLAN_FILE` through every remaining phase."
        : "Pass the same exact\n`PLAN_FILE` through every remaining stage and downstream handoff.";

    const selection = mode === "explicit" ? `Use the exact target explicitly authorized for writeback. If none was named, list the candidates below and ask which Plan to use. Never use a carried reference without authorization.

${noPlan}` : `If the consumer allows standalone work and the user has explicitly chosen to complete this task
from direct requirements or an exact non-Plan source, use that consumer's existing standalone branch
and inputs. Do not run Plan discovery for that choice. An already adopted primary Plan remains
binding for its task when the user supplies supplementary non-Plan material; consume that material
through the consumer's existing input rules. If the user explicitly changes the requirement source,
follow the consumer's existing source-change rules. Dedicated Plan review and orchestration still
require a formal Plan.

**Select the exact project Plan once.** For work that needs Plan selection, apply this precedence in order:

1. If the user explicitly names a Plan reference for this invocation, set \`PLAN_FILE\` to that exact reference.
2. Otherwise, if the user asks to list Plans, says the selected or carried Plan is not the right one, or
   asks for an older Plan, use the candidate-listing block below, even when this workflow already
   carries a reference.
3. Otherwise, if this workflow already carries an exact \`PLAN_FILE\` from an upstream step or the
   current session, keep it. Do not scan again.
4. Otherwise run the deterministic default-selection block. It selects the most recently modified
   canonical Plan for the current branch; when the branch has none, the most recently modified
   canonical Plan in the whole project. Equal update times go to the later Plan key. It then
   strictly reads that exact reference.

The readable key keeps the form
\`{user}--{branch}-plan-{YYYYMMDD}-{HHMMSS}.md\`. Use the recorded branch, not a substring of the key.
Keep \`PLAN_FILE\` as this exact reference. It is not a filesystem path. A working \`PLAN_TEMP\` is a local file.

An explicit or carried reference that cannot be read is an error. Follow the failure handling below;
silently replacing it would act on a different requirement.

\`\`\`bash
# PARAX_PLAN_DEFAULT_SELECTION_BEGIN
_PLAN_RESULT=$(bun "\${PARAX_ROOT}/bin/parax-plan.ts" select-default "\${_BRANCH:-}") || exit $?
printf '%s\\n' "$_PLAN_RESULT"
if [ "$_PLAN_RESULT" != NO_PLAN ]; then
  PLAN_FILE=\${_PLAN_RESULT%%$'\\n'*}
  PLAN_FILE=\${PLAN_FILE#PLAN_SELECTED=}
  PLAN_SNAPSHOT=\${_PLAN_RESULT#*$'\\n'}
fi
# PARAX_PLAN_DEFAULT_SELECTION_END
\`\`\`

The mode's no-plan action preserves this task's required inputs. The standalone and skip exits apply
only when this task may proceed without a Plan. If this task explicitly requires a Plan and none is
available, stop only its Plan-dependent steps. Continue other independent work.

${noPlan}

When the default selects a Plan, check it before telling the user about it.
Confirm that the parsed Problem Statement and goal match the current request or work. A Plan key,
branch, or update time is not proof of relevance. If they match, tell the user the exact reference
and its parsed \`planBase.sections.problemStatement\` before continuing. This is a notice, not another
approval gate. If they do not match, treat the result as \`NO_PLAN\` and follow the no-plan action
above; do not open the candidate list.`;

    return `Use formal Plan references of the form \`parax-plan://<slug>/<plan_key>\` for \`PLAN_FILE\` and \`PLAN_PUBLISHED\`. Never open a reference as a file.

${selection}

${mode === "explicit" ? "When no target was authorized" : "When step 2 applies"}, run this block once. It lists only project references, titles and Problem Statements in descending key timestamp order:

\`\`\`bash
# PARAX_PLAN_CANDIDATE_LIST_BEGIN
_PLAN_LIST=$(bun "\${PARAX_ROOT}/bin/parax-plan.ts" list) || exit $?
printf '%s\\n' "$_PLAN_LIST"
# PARAX_PLAN_CANDIDATE_LIST_END
\`\`\`

If the block returns \`NO_PLAN\`, follow this mode's no-plan action above. A list is not a selected snapshot.

For a successful, nonempty list, show each exact reference with its parsed \`planBase.title\` and \`planBase.sections.problemStatement\`
and ask the user which Plan to use. Set \`PLAN_FILE\` to the reference they choose.
Never choose a candidate by position, modification time, or \`Supersedes\`.

${mode === "explicit" ? "For the authorized reference or the chosen candidate, strictly read that reference with the block below." : `For an explicit reference, a carried reference, or a reference chosen from the candidate list, strictly read that reference
with the block below. The default-selection block already returned its strict snapshot; retain it
instead of running this block again.`}

\`\`\`bash
PLAN_SNAPSHOT=$(bun "\${PARAX_ROOT}/bin/parax-plan.ts" \\
  read-published "$PLAN_FILE") || {
  _PLAN_READ_EXIT=$?
  printf 'Plan read failed: %s\\n' "$PLAN_FILE" >&2
  exit "$_PLAN_READ_EXIT"
}
printf '%s\\n' "$PLAN_SNAPSHOT"
\`\`\`

**Handle query and read failures by the current task's dependency on the Plan.**
A non-zero exit ends that query or read. Report the actual diagnostic and failing reference; preserve
the non-zero result. Discard partial references from a failed project query and malformed content. Do not relabel errors
as \`NO_PLAN\` or automatically select another Plan.
- If the Plan is optional material, skip it and continue the consumer's existing independent work.
  Ask only for missing information needed to carry out the direct request.
- If the Plan is required for the current work, stop only the steps that depend on it and continue
  independent work. Preserve the confirmed requirement and exact target. A read failure does not
  release an already adopted primary Plan's requirement.
Apply this rule to explicit references, upstream handoffs and default discovery alike.

For independent work that has not adopted a Plan, use the consumer's existing empty reference, null or
none fields and skip Plan-dependent checks, reports and writebacks. Keep the failing reference in the
diagnostic only; it is not a usable Plan binding.

Only retain a snapshot for the Plan this task adopts.
Each successful \`read-published\` call returns one canonical JSON snapshot. Retain that complete object as
\`PLAN_SNAPSHOT\`, set \`PLAN_FILE\` from its exact \`planPath\`, and use only its \`body\` and typed
fields for this run. If an optional field is \`null\`, it has no content. Do not reopen the durable Plan, call a
second node parser, rescan after selection, or use \`Supersedes\` to choose a Plan. ${finalUse}`;
}
