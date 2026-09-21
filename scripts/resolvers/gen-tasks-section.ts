/**
 * @fileoverview 构建规划评审任务的阶段发布和聚合规则
 */

// 允许发射任务的规划评审阶段
const EMIT_PHASES = ["plan-review", "plan-design-review", "plan-eng-review"] as const;

/**
 * 生成单个规划评审阶段的任务发射规则
 *
 * 由 plan-review plan-design-review 和 plan-eng-review Skills 消费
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
findings do not become tasks. ${standaloneDesign
        ? `Display the confirmed task list using this fixed Markdown structure:

\`\`\`markdown
## Implementation Tasks

- [ ] **T1 (P1)** — <component> — <imperative title>
  - Surfaced by: plan-design-review — <specific finding>
  - Human effort: ~2h
  - Claude Code effort: ~15min
  - Files: <path>, <path>
  - Verify: <command or manual check>
\`\`\`

Display only; keep these tasks in their independent phase input. The Plan task node remains unchanged.`
        : "The model supplies only the values; the Plan writer owns the\nnode heading, ordering, checkbox grammar, task IDs, separators, and final Markdown bytes."}

Create one transient semantic input under the ParaX temporary directory:

\`\`\`bash
${standaloneDesign ? ': "\${PLAN_FILE:?set PLAN_FILE to the published Plan path}"' : ': "\${PLAN_TEMP:?set PLAN_TEMP to the complete staged Plan path}"'}
PLAN_TMP_DIR="\${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"
mkdir -p "$PLAN_TMP_DIR"
IMPLEMENTATION_TASKS_INPUT=$(mktemp "$PLAN_TMP_DIR/implementation-tasks.XXXXXXXX.json")
printf 'IMPLEMENTATION_TASKS_INPUT=%s\\n' "$IMPLEMENTATION_TASKS_INPUT"
\`\`\`

Write exactly one JSON object to \`IMPLEMENTATION_TASKS_INPUT\` with the Write tool.${standaloneDesign
        ? ""
        : " Do not use a\nheredoc, redirection, `jq`, or hand-written Markdown for this Plan node."} With tasks, use:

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
${standaloneDesign
        ? "Preserve the confirmed array order and retain the input until the independent phase tasks are published and strictly read back. The phase publisher consumes this input directly, including the explicit zero-task object. It does not create, replace, or remove the Plan task node."
        : `The Plan writer renders the values as \`Human effort: ~2h\` and \`Claude Code effort: ~45min\`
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
publish the phase artifact before the Plan publication succeeds.`}

${standaloneDesign
        ? "Task priorities describe implementation work: P1 must be resolved before release, P2 should land on this branch, and P3 is a follow-up TODO. Design Review remains informational and does not become a Ship gate."
        : "Task priorities keep their business meaning: P1 blocks ship — /review's completion audit marks an\nunfinished P1 as NOT DONE at its verdict gate, and /ship re-checks it at delivery; P2 should land on\nthis branch; P3 is a follow-up TODO."} If a finding produced no actionable task, do not invent one.

The caller publishes the phase task artifact only after the complete Plan transaction succeeds. The
separate phase-publication rule performs that terminal step; this staging rule never writes JSONL.`;
}

/**
 * 生成单个评审阶段的任务产物发布规则
 *
 * 由 plan-review plan-design-review 和 plan-eng-review Skills 在计划发布后消费
 * @param phase 任务来源阶段
 * @returns 阶段任务发布命令和失败规则
 */
export function genPhaseTasksPublish(phase?: string): string {
    if (!phase || !EMIT_PHASES.includes(phase as (typeof EMIT_PHASES)[number])) {
        throw new Error(
            `PHASE_TASKS_PUBLISH needs one of ${EMIT_PHASES.join(", ")} — got ${phase ?? "(none)"}`,
        );
    }
    const standaloneDesign = phase === "plan-design-review";
    const publication = standaloneDesign
        ? `PHASE_TASKS_PUBLISHED=$(bun \${PARAX_ROOT}/bin/parax-phase-tasks.ts publish '${phase}' "$PLAN_FILE" "$IMPLEMENTATION_TASKS_INPUT") || exit $?
PHASE_TASKS_FILE="\${PHASE_TASKS_PUBLISHED#PHASE_TASKS_PUBLISHED=}"
PHASE_TASKS_SNAPSHOT=$(bun \${PARAX_ROOT}/bin/parax-phase-tasks.ts read "$PHASE_TASKS_FILE") || exit $?
printf '%s\\n' "$PHASE_TASKS_SNAPSHOT"
printf '%s\\n' "$PHASE_TASKS_PUBLISHED"`
        : `bun \${PARAX_ROOT}/bin/parax-phase-tasks.ts publish '${phase}' "$PLAN_FILE" "$PLAN_FILE" || exit $?`;
    return `Run the production publisher only after the complete Plan command has reported success${standaloneDesign ? " and its strict readback has succeeded" : ""}:

\`\`\`bash
${publication}${standaloneDesign ? "" : '\nrm -f -- "$IMPLEMENTATION_TASKS_INPUT"'}
\`\`\`

${standaloneDesign
        ? "The TypeScript publisher strictly reads the independent task input and the exact published Plan, binding the artifact to that Plan without changing its tasks. Retain the full PHASE_TASKS_SNAPSHOT with path, metadata, and tasks. Compare phase, exact Plan basename, full commit, task count, and all task contents with the retained input and this publication. Display the exact task artifact path and confirmed task list, then remove IMPLEMENTATION_TASKS_INPUT. An exact retry with the same phase, Plan, full commit, and complete task contents reuses the existing artifact. Multiple identical publication results stop with the shared publisher error. This standalone Skill does not automatically pass tasks to Plan Case or Implement."
        : `The TypeScript publisher strictly reads the supplied complete Plan task source and binds the result to
that exact durable Plan identity. Standalone reviews pass the published Plan as both paths; Autoplan
passes its one staged Plan while phase outputs are still separate. The publisher rejects a missing node
or a task whose \`Surfaced by\` value names a different planning phase.`} It owns the SLUG directory,
\`tasks-${phase}-{YYYYMMDD}-{HHMMSS}.jsonl\` filename, collision allocation, the compact file-level
\`phase-complete\` record, the task field set and order, LF bytes, one final newline, private mode, the
cross-process family lock, same-directory atomic publication, strict readback, and exact-retry
deduplication. A task row preserves both \`effort_human\` and \`effort_cc\` alongside its task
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
    return `1. **Publish each applicable phase from its retained typed input.** Rebuild only the staged
   \`## Implementation Tasks\` node before each publication. The retained inputs remain the semantic
   source for their own phases; the durable Plan path supplies the shared Plan identity.

\`\`\`bash
: "\${PLAN_FILE:?set PLAN_FILE to the selected durable Plan path}"
: "\${PLAN_TEMP:?set PLAN_TEMP to the complete staged Plan path}"
: "\${PLAN_REVIEW_TASKS_INPUT:?retain the plan-review task input}"
: "\${PLAN_ENG_REVIEW_TASKS_INPUT:?retain the plan-eng-review task input}"

bun \${PARAX_ROOT}/bin/parax-plan.ts replace-tasks \\
  "$PLAN_TEMP" "$PLAN_REVIEW_TASKS_INPUT" || exit $?
bun \${PARAX_ROOT}/bin/parax-phase-tasks.ts publish \\
  plan-review "$PLAN_FILE" "$PLAN_TEMP" || exit $?

if [ "$UI_SCOPE" = "yes" ]; then
  : "\${DESIGN_REVIEW_TASKS_INPUT:?retain the plan-design-review task input}"
  bun \${PARAX_ROOT}/bin/parax-plan.ts replace-tasks \\
    "$PLAN_TEMP" "$DESIGN_REVIEW_TASKS_INPUT" || exit $?
  bun \${PARAX_ROOT}/bin/parax-phase-tasks.ts publish \\
    plan-design-review "$PLAN_FILE" "$PLAN_TEMP" || exit $?
elif [ "$DESIGN_REVIEW_TASKS_INPUT" != "none" ]; then
  printf '%s\\n' 'ERROR: no-UI Autoplan requires DESIGN_REVIEW_TASKS_INPUT=none' >&2
  exit 1
fi

bun \${PARAX_ROOT}/bin/parax-plan.ts replace-tasks \\
  "$PLAN_TEMP" "$PLAN_ENG_REVIEW_TASKS_INPUT" || exit $?
bun \${PARAX_ROOT}/bin/parax-phase-tasks.ts publish \\
  plan-eng-review "$PLAN_FILE" "$PLAN_TEMP" || exit $?
\`\`\`

2. **Aggregate only through the TypeScript consumer.** After every required phase artifact succeeds,
   read the strict JSONL family and replace the staged task node in one command:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-phase-tasks.ts aggregate-staged "$PLAN_FILE" "$PLAN_TEMP" || exit $?
\`\`\`

The TypeScript consumer reads the published phase JSONL family and owns JSONL parsing, Plan and
recent-commit selection, latest applicable artifact selection, exact deduplication, priority and phase
ordering, final task IDs, placeholder selection, and the canonical Plan-node write. The shell does not
construct JSONL or Markdown in shell, and the model never parses the phase files. A zero-task artifact is still the latest completed result
for its phase and therefore clears older tasks from that phase. Any strict-read, publication,
aggregation, or staged-write failure leaves every retained semantic input and \`PLAN_TEMP\` available
for diagnosis. Remove those inputs only after the final durable Plan publication succeeds.`;
}
