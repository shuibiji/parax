/**
 * @fileoverview 构建规划评审任务的阶段发布和聚合规则
 */

// 允许发射任务的规划评审阶段
const EMIT_PHASES = ["plan-review", "plan-design-review", "plan-case-review", "plan-eng-review"] as const;

/**
 * 生成单个规划评审阶段的任务发射规则
 *
 * 由 plan-review plan-design-review plan-case-review 和 plan-eng-review Skills 消费
 * @param phase 任务来源阶段
 * @returns 结构化计划输入和阶段任务发布规则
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
mkdir -p "$PLAN_TMP_DIR"
IMPLEMENTATION_TASKS_INPUT=$(mktemp "$PLAN_TMP_DIR/implementation-tasks.XXXXXXXX.json")
printf 'IMPLEMENTATION_TASKS_INPUT=%s\\n' "$IMPLEMENTATION_TASKS_INPUT"
\`\`\`

Write exactly one JSON object to \`IMPLEMENTATION_TASKS_INPUT\` with the Write tool. Do not use a
heredoc, redirection, \`jq\`, or hand-written Markdown for this Plan node. With tasks, use:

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
The root fields and every task field are closed. Priorities are only \`P1 | P2 | P3\`;
\`effortHuman\` and \`effortCc\` use \`~<positive integer><min|h|d|w>\`, such as \`~15min\`,
\`~2h\`, \`~3d\`, or \`~1w\`; \`files\` must be a non-empty string array for every task.
The Plan writer renders the values as \`Human effort: ~2h\` and \`Claude Code effort: ~45min\`
lines. Preserve array order: the TypeScript
writer assigns \`T1\`, \`T2\`, and later IDs from that order. Then stage exactly one fixed node:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-plan.ts replace-tasks \\
  "$PLAN_TEMP" "$IMPLEMENTATION_TASKS_INPUT" || exit $?
\`\`\`

A parser, shape, or staged-write failure leaves both \`PLAN_TEMP\` and
\`IMPLEMENTATION_TASKS_INPUT\` available for diagnosis and leaves \`PLAN_FILE\` unchanged. An exact
successful retry replaces the one owned node with the same canonical bytes; it never duplicates the
heading or task IDs. Retain the semantic input until the caller publishes the complete Plan. Do not
publish the phase artifact before the Plan publication succeeds in a standalone run. Under Autoplan,
retain the input for the parent's pre-gate phase publication and aggregation.

${standaloneDesign
        ? "Task priorities describe implementation work: P1 must be resolved before release, P2 should land on this branch, and P3 is a follow-up TODO. Design Review remains informational and does not become a Ship gate."
        : "Task priorities keep their business meaning: P1 blocks ship — /review's completion audit marks an\nunfinished P1 as NOT DONE at its verdict gate, and /ship re-checks it at delivery; P2 should land on\nthis branch; P3 is a follow-up TODO."} If a finding produced no actionable task, do not invent one.

A standalone caller publishes the phase task artifact only after the complete Plan transaction succeeds. The
separate phase-publication rule performs that terminal step; this staging rule never writes JSONL. Under Autoplan, the parent owns publication and uses its
existing pre-gate aggregation rule with retained inputs; do not run standalone finalization early.`;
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
    const publication = strictReadback
        ? `PHASE_TASKS_PUBLISHED=$(bun \${PARAX_ROOT}/bin/parax-phase-tasks.ts publish '${phase}' "$PLAN_FILE" "$PLAN_FILE") || exit $?
PHASE_TASKS_FILE="\${PHASE_TASKS_PUBLISHED#PHASE_TASKS_PUBLISHED=}"
PHASE_TASKS_SNAPSHOT=$(bun \${PARAX_ROOT}/bin/parax-phase-tasks.ts read "$PHASE_TASKS_FILE") || exit $?
printf '%s\\n' "$PHASE_TASKS_SNAPSHOT"
printf '%s\\n' "$PHASE_TASKS_PUBLISHED"`
        : `bun \${PARAX_ROOT}/bin/parax-phase-tasks.ts publish '${phase}' "$PLAN_FILE" "$PLAN_FILE" || exit $?`;
    return `Run the production publisher only after the complete Plan command has reported success${strictReadback ? " and its strict readback has succeeded" : ""}:

\`\`\`bash
${publication}${strictReadback ? "" : '\nrm -f -- "$IMPLEMENTATION_TASKS_INPUT"'}
\`\`\`

${strictReadback
        ? "The TypeScript publisher strictly reads the published Plan's Implementation Tasks node and binds the artifact to that exact Plan. Retain the full PHASE_TASKS_SNAPSHOT with path, metadata, and tasks. Compare phase, exact Plan basename, full commit, task count, and all task contents with the retained input and this publication. Display the exact task artifact path and confirmed task list, then remove IMPLEMENTATION_TASKS_INPUT. This standalone Skill does not automatically pass tasks to Plan Case or Implement."
        : `The TypeScript publisher strictly reads the supplied complete Plan task source and binds the result to
that exact durable Plan identity. Standalone reviews pass the published Plan as both paths; Autoplan
passes its one staged Plan while phase outputs are still separate. The publisher rejects a missing task node.`}

The existing publisher validates every \`Surfaced by\` source as a supported planning phase, then
selects only this phase's tasks. Other valid phases are not rejected and do not enter this phase's record.
Before publication, confirm that the retained input matches this completed phase; a filtered empty result
is not proof that the phase actually finished with zero tasks. Invalid planning sources are rejected.

It owns the SLUG directory,
\`tasks-${phase}-{YYYYMMDD}-{HHMMSS}.jsonl\` filename, collision allocation, the compact file-level
\`phase-complete\` record, the task field set and order, LF bytes, one final newline, private mode, the
cross-process family lock, same-directory atomic publication, strict readback, and exact-retry
deduplication. Only the latest artifact for the same Plan and phase can be reused, and only when its
full commit and complete task contents match. Otherwise publish a new artifact, even when its contents match an older artifact.
A task row preserves both \`effort_human\` and \`effort_cc\` alongside its task
values; phase, Plan, commit, and task count appear once in the file-level record. A successful zero-task run contains only that record with \`task_count:0\`.
A failed or interrupted publication never exposes a partial consumable JSONL file. Keep
\`IMPLEMENTATION_TASKS_INPUT\` on failure for diagnosis and remove it only after success.`;
}

/**
 * 生成 Autoplan 阶段的跨评审任务聚合规则
 *
 * 由 autoplan Skill 消费并把最新有效任务写回计划正文
 * @returns 严格任务选择和计划合并规则
 */
export function genTasksSectionAggregate(): string {
    return `1. **Check every current phase input before publication.** Retain the exact input for each
   completed phase. A required phase with no current input stops aggregation; old history cannot fill
   the gap. UI applicability comes from the caller, not from task files or an inferred design scope.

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
\`\`\`

2. **Publish and strictly read each applicable phase.** Rebuild only the staged
   \`## Implementation Tasks\` node from that phase's retained semantic input. The formal Plan path
   supplies identity; the current revision supplies this stage's actual tasks, not final approval.

\`\`\`bash
for PHASE in "\${AUTOPLAN_PHASES[@]}"
do
  case "$PHASE" in
    plan-review) PHASE_INPUT="$PLAN_REVIEW_TASKS_INPUT" ;;
    plan-design-review) PHASE_INPUT="$DESIGN_REVIEW_TASKS_INPUT" ;;
    plan-case-review) PHASE_INPUT="$PLAN_CASE_REVIEW_TASKS_INPUT" ;;
    plan-eng-review) PHASE_INPUT="$PLAN_ENG_REVIEW_TASKS_INPUT" ;;
  esac
  bun \${PARAX_ROOT}/bin/parax-plan.ts replace-tasks "$PLAN_TEMP" "$PHASE_INPUT" || exit $?
  PHASE_TASKS_PUBLISHED=$(bun \${PARAX_ROOT}/bin/parax-phase-tasks.ts publish "$PHASE" "$PLAN_FILE" "$PLAN_TEMP") || exit $?
  PHASE_TASKS_FILE="\${PHASE_TASKS_PUBLISHED#PHASE_TASKS_PUBLISHED=}"
  bun \${PARAX_ROOT}/bin/parax-phase-tasks.ts read "$PHASE_TASKS_FILE" || exit $?
done
\`\`\`

3. **Aggregate through the same TypeScript consumer with the same applicability.** After every required
   publication and read succeeds, pass those phase names to its existing selection step:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-phase-tasks.ts aggregate-staged "$PLAN_FILE" "$PLAN_TEMP" "\${AUTOPLAN_PHASES[@]}" || exit $?
\`\`\`

The TypeScript consumer reads the published phase JSONL family and owns strict parsing, exact Plan and
recent-five-commit selection, each applicable phase's latest result, exact deduplication, priority and
phase ordering, final task IDs and the canonical node write. With no UI, design history is excluded from
this aggregation but remains on disk. Omitting the optional phase arguments keeps independent historical
source aggregation unchanged; no other call inherits this Autoplan applicability.

A real zero-task result replaces the phase's old work; a skipped phase produces no completion record.
The shell does not construct JSONL or Markdown in shell, and the model never edits the combined task list
to hide a mismatch. Verify the aggregate against the current Plan and retained inputs; send real semantic
conflicts to the parent's existing reassessment flow. Any failure leaves every retained semantic input
and \`PLAN_TEMP\` available for diagnosis. Remove inputs only after final Plan publication succeeds.`;
}
