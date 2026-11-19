/**
 * @fileoverview 构建规划评审任务的阶段发布和聚合规则
 */

// 支持任务暂存和发布的规划评审阶段
const EMIT_PHASES = ["plan-review", "plan-design-review", "plan-case-review", "plan-eng-review"] as const;

/**
 * 生成单个规划评审阶段的任务暂存规则
 *
 * 由 plan-review plan-design-review plan-case-review 和 plan-eng-review Skills 消费
 * @param phase 任务来源阶段
 * @returns 任务语义输入和暂存规则
 */
export function genTasksSectionEmit(phase?: string): string {
    if (!phase || !EMIT_PHASES.includes(phase as (typeof EMIT_PHASES)[number])) {
        throw new Error(
            `TASKS_SECTION_EMIT needs one of ${EMIT_PHASES.join(", ")} — got ${phase ?? "(none)"}`,
        );
    }
    const standaloneDesign = phase === "plan-design-review";
    return `Synthesize findings into build-actionable semantic task records. Rejected and deferred
findings do not become tasks. The model supplies only the values; the Plan writer owns the
node heading, ordering, checkbox grammar, task IDs, separators, and final Markdown bytes.

Create one transient semantic input under the ParaX temporary directory:

\`\`\`bash
: "\${PLAN_TEMP:?set PLAN_TEMP to the complete staged Plan path}"
PLAN_TMP_DIR="\${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"
mkdir -p "$PLAN_TMP_DIR" || exit $?
IMPLEMENTATION_TASKS_INPUT=$(mktemp "$PLAN_TMP_DIR/implementation-tasks.XXXXXXXX.json") || exit $?
printf 'IMPLEMENTATION_TASKS_INPUT=%s\\n' "$IMPLEMENTATION_TASKS_INPUT"
\`\`\`

Use the host's file editor to write exactly one JSON object at the printed path. In a new shell,
set \`IMPLEMENTATION_TASKS_INPUT\` to that same printed path before running the writer. If the input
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
Every new task in this phase must use \`checked: false\`. The root and task fields are closed.
Priorities are only \`P1 | P2 | P3\`;
\`effortHuman\` and \`effortCc\` use \`~<positive integer><min|h|d|w>\`, such as \`~15min\`,
\`~2h\`, \`~3d\`, or \`~1w\`; \`files\` must be a non-empty string array for every task.
The Plan writer renders the values as \`Human effort: ~2h\` and \`Claude Code effort: ~45min\`
lines. Preserve array order: the TypeScript
writer assigns \`T1\`, \`T2\`, and later IDs from that order. Then stage exactly one fixed node:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-plan.ts" replace-tasks \\
  "$PLAN_TEMP" "$IMPLEMENTATION_TASKS_INPUT" || exit $?
\`\`\`

If parsing or staging fails, keep the input, working Plan and diagnostic. This step never writes
JSONL or changes the durable Plan. Retain the input: standalone reviews publish the phase artifact
after the complete Plan succeeds; under Autoplan the parent uses it for pre-gate aggregation.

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
    if (!phase || !EMIT_PHASES.includes(phase as (typeof EMIT_PHASES)[number])) {
        throw new Error(
            `PHASE_TASKS_PUBLISH needs one of ${EMIT_PHASES.join(", ")} — got ${phase ?? "(none)"}`,
        );
    }
    const strictReadback = phase === "plan-design-review" || phase === "plan-case-review";
    const publish = `bun "\${PARAX_ROOT}/bin/parax-phase-tasks.ts" publish '${phase}' "$PLAN_FILE" "$PLAN_FILE"`;
    const publication = strictReadback
        ? `PHASE_TASKS_PUBLISHED=$(${publish}) || exit $?
printf '%s\\n' "$PHASE_TASKS_PUBLISHED"
PHASE_TASKS_FILE="\${PHASE_TASKS_PUBLISHED#PHASE_TASKS_PUBLISHED=}"
bun "\${PARAX_ROOT}/bin/parax-phase-tasks.ts" read "$PHASE_TASKS_FILE" || exit $?`
        : `${publish} || exit $?`;
    return `Before publication, use the retained input and the task node from the successful Plan transaction${strictReadback ? " and its strict Plan readback" : ""}.
The selected ${phase} tasks must match this phase's final decisions. Publish zero tasks only if this
phase completed with none. If the input belongs to another phase or the results disagree, keep the
input and resolve the discrepancy before publishing. The publisher validates every \`Surfaced by\` source as a supported planning phase, then
selects only this phase's tasks. Other valid phases are not rejected and do not enter this phase's record.
Invalid planning sources are rejected; a missing task node is an error.

\`\`\`bash
${publication}
\`\`\`

The publisher strictly reads the supplied complete Plan task source and binds the result to the
selected durable Plan. Keep the returned \`PHASE_TASKS_PUBLISHED=<path>\`. If publication is unconfirmed,
keep the input and diagnostic; do not claim success. Resolve the write's status before any needed retry.
${strictReadback ? `A failed delivery read leaves the published Plan and phase artifact intact. Keep the exact path, input and
read error. Resume the read at that path without publishing again. Match the returned path to the publish receipt, the phase to ${phase}, and the Plan basename to the selected Plan.
Compare \`task_count\` and the ordered rows with this phase's retained tasks: priority, component, title, finding,
both effort values, files and verification. The phase prefix of \`Surfaced by\` matches the file header; its finding
text becomes \`source_finding\`. Task IDs and checkboxes belong to the Plan, not the JSONL rows.
The publisher records its checkout's commit and branch. Compare them only with independent evidence from the time of publication;
otherwise report the values as recorded. A later HEAD is not that evidence. Keep the input and pause the affected handoff on a mismatch.
${phase === "plan-design-review" ? "Display the exact task artifact path and confirmed task list. No separate Git check is required for design delivery." : "Case requires the commit comparison. If its publication-time evidence is missing, report that the commit comparison is pending. Keep the path, readback and input; pause only the handoff that requires it. Once confirmed, retain the path and tasks for the caller's completion summary after its approved TODOs."}
` : ""}
After ${strictReadback ? "the delivery read and required comparisons succeed" : "publication succeeds"}, clean up in a separate step. Set \`IMPLEMENTATION_TASKS_INPUT\` to the retained path in that shell:

\`\`\`bash
rm -f -- "$IMPLEMENTATION_TASKS_INPUT"
\`\`\`

Report a cleanup error as such and continue with the confirmed result; do not repeat the publication.
The project directory holds \`tasks-${phase}-{YYYYMMDD}-{HHMMSS}.jsonl\`. Only the latest artifact for the same Plan and phase can be reused, and only when its
full commit, branch, and complete task contents match. Otherwise the publisher creates a new artifact,
even when its contents match an older artifact. Each task retains both effort values;
phase, Plan, commit, current branch, and task count appear once in the file-level record. A completed
zero-task phase contains only that \`phase-complete\` record with \`task_count:0\`.`;
}

/**
 * 生成 Autoplan 阶段的跨评审任务聚合规则
 *
 * 由 autoplan Skill 消费并把最新有效任务写回计划正文
 * @returns 严格任务选择和计划合并规则
 */
export function genTasksSectionAggregate(): string {
    return `Before presenting the final approval gate, use the caller's UI decision and each completed phase's
retained input. Match the tasks selected for that phase to its final decisions. A file from another
phase is not a zero-task result. If any required input is missing or disagrees, keep the results and
pause publication and aggregation; history cannot fill the gap. A skipped phase publishes nothing.

Run the following in one Bash call. Each phase replaces only the working Plan's task node, then
publishes it using the formal Plan path for identity. This does not publish or approve the Plan.

\`\`\`bash
: "\${PLAN_FILE:?set PLAN_FILE to the selected durable Plan path}"
: "\${PLAN_TEMP:?set PLAN_TEMP to the complete staged Plan path}"
: "\${PLAN_REVIEW_TASKS_INPUT:?retain the plan-review task input}"
: "\${PLAN_CASE_REVIEW_TASKS_INPUT:?retain the plan-case-review task input}"
: "\${PLAN_ENG_REVIEW_TASKS_INPUT:?retain the plan-eng-review task input}"
: "\${UI_SCOPE:?set UI_SCOPE from the current Plan}"
AUTOPLAN_PHASES=(plan-review plan-case-review plan-eng-review)
if [ "$UI_SCOPE" = "yes" ]; then
  : "\${DESIGN_REVIEW_TASKS_INPUT:?retain the plan-design-review task input}"
  AUTOPLAN_PHASES=(plan-review plan-design-review plan-case-review plan-eng-review)
elif [ "$UI_SCOPE" != "no" ] || [ "$DESIGN_REVIEW_TASKS_INPUT" != "none" ]; then
  printf '%s\\n' 'ERROR: no-UI Autoplan requires UI_SCOPE=no and DESIGN_REVIEW_TASKS_INPUT=none' >&2
  exit 1
fi
for PHASE_INPUT in "$PLAN_REVIEW_TASKS_INPUT" "$PLAN_CASE_REVIEW_TASKS_INPUT" "$PLAN_ENG_REVIEW_TASKS_INPUT"
do
  if [ ! -f "$PHASE_INPUT" ]; then
    printf 'ERROR: missing current phase input: %s\\n' "$PHASE_INPUT" >&2
    exit 1
  fi
done
if [ "$UI_SCOPE" = "yes" ] && [ ! -f "$DESIGN_REVIEW_TASKS_INPUT" ]; then
  printf 'ERROR: missing current design phase input: %s\\n' "$DESIGN_REVIEW_TASKS_INPUT" >&2
  exit 1
fi

for PHASE in "\${AUTOPLAN_PHASES[@]}"
do
  case "$PHASE" in
    plan-review) PHASE_INPUT="$PLAN_REVIEW_TASKS_INPUT" ;;
    plan-design-review) PHASE_INPUT="$DESIGN_REVIEW_TASKS_INPUT" ;;
    plan-case-review) PHASE_INPUT="$PLAN_CASE_REVIEW_TASKS_INPUT" ;;
    plan-eng-review) PHASE_INPUT="$PLAN_ENG_REVIEW_TASKS_INPUT" ;;
  esac
  bun "\${PARAX_ROOT}/bin/parax-plan.ts" replace-tasks "$PLAN_TEMP" "$PHASE_INPUT" || exit $?
  bun "\${PARAX_ROOT}/bin/parax-phase-tasks.ts" publish "$PHASE" "$PLAN_FILE" "$PLAN_TEMP" || exit $?
done
bun "\${PARAX_ROOT}/bin/parax-phase-tasks.ts" aggregate-staged "$PLAN_FILE" "$PLAN_TEMP" "\${AUTOPLAN_PHASES[@]}" || exit $?
\`\`\`

Keep each successful publication path. If a step fails, keep its diagnostic and prior successes;
resume only the unfinished work for unchanged inputs. Aggregate only after all required phases have
published, passing the entire applicable phase list. Read an individual file at its returned path
only when its contents are needed to resolve a specific missing detail.

The TypeScript consumer reads the published phase JSONL family. It selects the latest record for each
applicable phase of this Plan on this branch within the last five commits. It deduplicates by component,
sorted files and title, keeping the highest priority and breaking ties in phase order. It writes the
ordered tasks to the working Plan and assigns their final IDs. A real zero-task result replaces that
phase's old work. With no UI, design history stays on disk and is excluded from this aggregation.
Independent historical aggregation without phase arguments keeps its existing scope.

For the gate, use \`implementationTasks\` from a strict snapshot of the working Plan taken after the merge.
Reuse that snapshot if available; otherwise run \`bun "\${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$PLAN_TEMP"\`.
The \`tasks\` or \`empty\` receipt alone does not contain the list. Compare the merged node with this
Plan and the retained phase results; present its tasks or its actual empty result. If the snapshot
read fails, keep the merge and diagnostic; only the dependent check and handoff wait. Take real
semantic conflicts back to the caller's reassessment step; never edit the combined list by hand.
Keep all phase inputs and \`PLAN_TEMP\` on failure. Clean up the inputs only after final Plan publication.`;
}
