/**
 * @fileoverview 构建规划评审任务的阶段发布和聚合规则
 */

import {PLAN_REVIEW_PHASES} from "../../lib/services/plan";

/**
 * 生成单个规划评审阶段的任务暂存规则
 *
 * 由 plan-review plan-design-review plan-case-review 和 plan-eng-review Skills 消费
 * @param phase 任务来源阶段
 * @returns 任务语义输入和暂存规则
 */
export function genTasksSectionEmit(phase?: string): string {
    if (!PLAN_REVIEW_PHASES.some(candidate => candidate === phase)) {
        throw new Error(
            `TASKS_SECTION_EMIT needs one of ${PLAN_REVIEW_PHASES.join(", ")}: got ${phase ?? "(none)"}`,
        );
    }
    const standaloneDesign = phase === "plan-design-review";
    return `Synthesize findings into build-actionable semantic task records. Rejected and deferred
findings do not become tasks. The model supplies only the values; the Plan writer owns the
node heading, ordering, checkbox grammar, task IDs, separators, and final Markdown bytes.

Create one transient semantic input under the ParaX temporary directory:

\`\`\`bash
PLAN_TMP_DIR="\${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"
mkdir -p "$PLAN_TMP_DIR" || exit $?
IMPLEMENTATION_TASKS_INPUT=$(bun -e '
import {writeFileSync} from "node:fs";
import {join} from "node:path";
const path = join(process.argv[1], "implementation-tasks." + crypto.randomUUID() + ".json");
writeFileSync(path, "", {flag: "wx", mode: 0o600});
console.log(path);' "$PLAN_TMP_DIR") || exit $?
printf 'IMPLEMENTATION_TASKS_INPUT=%s\\n' "$IMPLEMENTATION_TASKS_INPUT"
\`\`\`

Use the host's file editor to write exactly one JSON object at the printed path. In a new shell,
set \`IMPLEMENTATION_TASKS_INPUT\` to that same printed path and \`PLAN_TEMP\` to the working Plan path
before running the writer. If the input
write fails, keep the error and pause staging. Do not use a heredoc, redirection, \`jq\`, or
hand-written Markdown for this Plan node. With tasks, use:

\`\`\`json
{
  "tasks": [
    {
      "checked": false,
      "priority": "P1",
      "component": "storage",
      "title": "Handle failed writes",
      "surfacedBy": "${phase} — specific finding text",
      "effortHuman": "~2h",
      "effortCc": "~45min",
      "files": ["src/storage.ts", "test/storage.test.ts"],
      "verify": "bun test test/storage.test.ts"
    }
  ],
  "placeholder": null
}
\`\`\`

With no actionable task, write \`{"tasks":[],"placeholder":"No new tasks from ${phase}."}\`.
Every new task in this phase must use \`checked: false\`. Use only the fields shown above.
Priorities are only \`P1 | P2 | P3\`;
\`effortHuman\` and \`effortCc\` use \`~<positive integer><min|h|d|w>\`, such as \`~15min\`,
\`~2h\`, \`~3d\`, or \`~1w\`; \`files\` must be a non-empty string array for every task.
The Plan writer renders the values as \`Human effort: ~2h\` and \`Claude Code effort: ~45min\`
lines. Preserve array order: the TypeScript
writer assigns \`T1\`, \`T2\`, and later IDs from that order. Then stage exactly one fixed node:

\`\`\`bash
: "\${PLAN_TEMP:?set PLAN_TEMP to the complete staged Plan path}"
bun "\${PARAX_ROOT}/bin/parax-plan.ts" replace-tasks \\
  "$PLAN_TEMP" "$IMPLEMENTATION_TASKS_INPUT" || exit $?
\`\`\`

If parsing or staging fails, keep the input, working Plan and diagnostic. This step never writes
a phase batch or changes the durable Plan. Retain the input: standalone reviews publish the phase artifact
after the complete Plan succeeds; managed single stages do the same. Only inline Autoplan returns the input for pre-gate aggregation.

Task priorities describe implementation work: P1 must be resolved before release, P2 should land on
this branch, and P3 is a follow-up TODO.${standaloneDesign ? " Design Review itself remains informational and does not become a Ship gate." : ""} If a finding produced no actionable task, do not invent one.`;
}

/**
 * 生成单个评审阶段的任务产物发布规则
 *
 * 由 plan-review plan-design-review plan-case-review 和 plan-eng-review Skills 在计划发布后消费
 * @param phase 任务来源阶段
 * @returns 阶段任务发布命令和失败规则
 */
export function genPhaseTasksPublish(phase?: string): string {
    if (!PLAN_REVIEW_PHASES.some(candidate => candidate === phase)) {
        throw new Error(
            `PHASE_TASKS_PUBLISH needs one of ${PLAN_REVIEW_PHASES.join(", ")}: got ${phase ?? "(none)"}`,
        );
    }
    const strictReadback = phase !== "plan-review";
    const publish = `bun "\${PARAX_ROOT}/bin/parax-phase-tasks.ts" publish '${phase}' "$PLAN_FILE" "$PLAN_FILE"`;
    const publication = strictReadback
        ? `PHASE_TASKS_PUBLISHED=$(${publish}) || exit $?
printf '%s\\n' "$PHASE_TASKS_PUBLISHED"
PHASE_TASKS_RUN_ID="\${PHASE_TASKS_PUBLISHED#PHASE_TASKS_PUBLISHED=}"
bun "\${PARAX_ROOT}/bin/parax-phase-tasks.ts" read "$PHASE_TASKS_RUN_ID" || exit $?`
        : `${publish} || exit $?`;
    return `Before publication, use the retained input and the task node from the successful Plan transaction${strictReadback ? " and its strict Plan readback" : ""}.
The selected ${phase} tasks must match this phase's final decisions. Publish zero tasks only if this
phase completed with none. If the input belongs to another phase or the results disagree, keep the
input and resolve the discrepancy before publishing. The publisher checks the Plan's task sources and publishes only this phase's tasks.

\`\`\`bash
${publication}
\`\`\`

The publisher strictly reads the supplied complete Plan task source and binds the result to the
selected durable Plan. Keep the returned \`PHASE_TASKS_PUBLISHED=<run_id>\`. If publication is unconfirmed,
keep the input and diagnostic; do not claim success. Resolve the write's status before any needed retry.
${strictReadback ? `A failed delivery read leaves the published Plan and phase artifact intact. Keep the exact run ID, input and
read error. Resume the read by that ID without publishing again. Match the returned \`path\` (run ID) to the publish receipt, the phase to ${phase}, and the Plan basename to the selected Plan.
Compare \`task_count\` and the ordered rows with this phase's retained tasks: priority, component, title, finding,
both effort values, files and verification. The phase prefix of \`Surfaced by\` matches the phase metadata; its finding
text becomes \`source_finding\`. Task IDs and checkboxes belong to the Plan, not the task rows.
The publisher records its checkout's commit and branch. Compare them only with independent evidence from the time of publication;
otherwise report the values as recorded. A later HEAD is not that evidence. Keep the input and pause the affected handoff on a mismatch.
${phase === "plan-case-review" ? "Case requires the commit comparison. If its publication-time evidence is missing, report that the commit comparison is pending. Keep the run ID, readback and input; pause only the handoff that requires it. Once confirmed, retain the run ID and tasks for the caller's completion summary after its approved TODOs." : "Display the exact task run ID and confirmed task list. No separate Git check is required for delivery."}
For a managed single stage, keep the original \`runId\` in the phase checkpoint and retain the input while checks are pending.
Set \`readBack: true\` only after all required comparisons succeed.${phase === "plan-case-review" ? " Include the independent full commit from publication time as `publicationCommit` in the checkpoint." : ""}
` : ""}
After ${strictReadback ? "the delivery read and required comparisons succeed" : "publication succeeds"}, clean up in a separate step. Set \`IMPLEMENTATION_TASKS_INPUT\` to the retained path in that shell:

\`\`\`bash
rm -f -- "$IMPLEMENTATION_TASKS_INPUT"
\`\`\`

Report a cleanup error as such and continue with the confirmed result; do not repeat the publication.
The project stores one ordered batch in \`parax_phase_tasks\`. Use the returned run ID for new and reused batches. A zero-task run stores only \`empty-run\` at order 0. Publication returns only the run ID; \`read\` returns \`metadata.kind=phase-complete\` and \`task_count:0\`.`;
}

/**
 * 生成 Autoplan 阶段的跨评审任务聚合规则
 *
 * 供 Autoplan 在批准前用本轮阶段输入更新工作稿
 * @returns 工作稿的任务合并与预览规则
 */
export function genTasksSectionAggregate(): string {
    const [review, design, cases, engineering] = PLAN_REVIEW_PHASES;
    return `Before presenting the final approval gate, preview only this run's completed phases from their
retained semantic inputs. Match each phase's input to its final decisions. Keep a real zero-task input;
exclude a skipped phase and its old batches. A missing required input stops the preview. Historical tasks
cannot fill the gap. This step changes only the working Plan, never the durable Plan or published phase batches.

Run the following in one shell call:

\`\`\`bash
: "\${PLAN_FILE:?set PLAN_FILE to the selected durable Plan reference}"
: "\${PLAN_TEMP:?set PLAN_TEMP to the complete staged Plan path}"
: "\${PLAN_REVIEW_TASKS_INPUT:?retain the ${review} task input}"
: "\${PLAN_CASE_REVIEW_TASKS_INPUT:?retain the ${cases} task input}"
: "\${PLAN_ENG_REVIEW_TASKS_INPUT:?retain the ${engineering} task input}"
: "\${UI_SCOPE:?set UI_SCOPE from the current Plan}"
PHASE_INPUTS=(${review} "$PLAN_REVIEW_TASKS_INPUT")
if [ "$UI_SCOPE" = "yes" ]; then
  : "\${DESIGN_REVIEW_TASKS_INPUT:?retain the ${design} task input}"
  PHASE_INPUTS+=(${design} "$DESIGN_REVIEW_TASKS_INPUT")
elif [ "$UI_SCOPE" != "no" ]; then
  printf '%s\\n' 'ERROR: UI_SCOPE must be yes or no' >&2
  exit 1
fi
PHASE_INPUTS+=(${cases} "$PLAN_CASE_REVIEW_TASKS_INPUT" ${engineering} "$PLAN_ENG_REVIEW_TASKS_INPUT")
bun "\${PARAX_ROOT}/bin/parax-phase-tasks.ts" aggregate-staged "$PLAN_FILE" "$PLAN_TEMP" "\${PHASE_INPUTS[@]}" || exit $?
\`\`\`

Use \`implementationTasks\` from the strict working Plan snapshot after the merge, or run
\`bun "\${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$PLAN_TEMP"\` if the snapshot is not available.
The \`PHASE_TASKS_AGGREGATED=tasks\` or \`PHASE_TASKS_AGGREGATED=empty\` receipt reports status only.
Compare the snapshot with the retained inputs and
present the ordered, deduplicated tasks or the actual empty result. Keep all phase inputs and
\`PLAN_TEMP\` on failure. Return semantic conflicts to their owning phase. The parent publishes and
rereads the phase artifacts only after final acceptance; standalone historical aggregation is unchanged.`;
}
