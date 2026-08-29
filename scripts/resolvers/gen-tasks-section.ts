/**
 * @fileoverview 构建规划评审任务的阶段发布和聚合规则
 */

// 允许发射任务的规划评审阶段
const EMIT_PHASES = ["plan-review", "design-review", "plan-eng-review"] as const;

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
      "files": ["src/storage.ts", "test/storage.test.ts"],
      "verify": "bun test test/storage.test.ts"
    }
  ],
  "placeholder": null
}
\`\`\`

With no actionable task, write \`{"tasks":[],"placeholder":"No new tasks from ${phase}."}\`.
The root fields and every task field are closed. Priorities are only \`P1 | P2 | P3\`; \`files\`
must be a non-empty string array for every task. Preserve array order: the TypeScript writer assigns
\`T1\`, \`T2\`, and later IDs from that order. Then stage exactly one fixed node:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-plan-artifact.ts implementation-tasks-replace-staged \\
  "$PLAN_TEMP" "$IMPLEMENTATION_TASKS_INPUT" || exit $?
\`\`\`

A parser, shape, or staged-write failure leaves both \`PLAN_TEMP\` and
\`IMPLEMENTATION_TASKS_INPUT\` available for diagnosis and leaves \`PLAN_FILE\` unchanged. An exact
successful retry replaces the one owned node with the same canonical bytes; it never duplicates the
heading or task IDs. Retain the semantic input until the caller publishes the complete Plan. Do not
publish the phase artifact before the Plan publication succeeds.

Task priorities keep their business meaning: P1 blocks ship — /review's completion audit marks an
unfinished P1 as NOT DONE at its verdict gate, and /ship re-checks it at delivery; P2 should land on
this branch; P3 is a follow-up TODO. If a finding produced no actionable task, do not invent one.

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
    return `Run the production publisher only after the complete Plan command has reported success:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-phase-tasks.ts publish '${phase}' "$PLAN_FILE" || exit $?
rm -f -- "$IMPLEMENTATION_TASKS_INPUT"
\`\`\`

The TypeScript publisher strictly re-reads the exact durable Plan under its Plan lock and derives the
phase records from its validated \`## Implementation Tasks\` node. It rejects a missing node, a task
whose \`Surfaced by\` value does not name ${phase}, or a Plan changed to different task values. It owns
the SLUG directory, \`tasks-${phase}-{YYYYMMDD}-{HHMMSS}.jsonl\` filename, collision allocation,
\`phase-complete\` and \`task\` field sets and field order, common run identity, contiguous source IDs,
LF bytes, one final newline, the cross-process family lock, and same-directory atomic publication.
A successful zero-task run contains only the \`phase-complete\` record with \`task_count:0\`.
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
    return `1. **Use only the staged Plan transaction.** Do not touch existing
   \`## PARAX REVIEW REPORT\` or \`## PARAX CASE REPORT\` sections. The TypeScript Plan writer owns
   the Decision Audit Trail and Implementation Tasks headings, order, cardinality, and Markdown grammar.

2. **Strictly aggregate the phase task family and merge its typed result.** Run one production command:

\`\`\`bash
: "\${PLAN_FILE:?set PLAN_FILE to the exact selected durable Plan path}"
: "\${PLAN_TEMP:?set PLAN_TEMP to the complete staged Plan path}"
bun \${PARAX_ROOT}/bin/parax-phase-tasks.ts aggregate-staged \\
  "$PLAN_FILE" "$PLAN_TEMP" || exit $?
\`\`\`

The TypeScript command computes the current SLUG directory and strictly parses every canonical
\`tasks-*.jsonl\` candidate before selection. It rejects malformed bytes, filenames, fields, field order,
types, enums, common-identity drift, noncontiguous task IDs, count mismatches, and ambiguous duplicate
run IDs. It then selects only the exact Plan basename, current safe branch, recent five-commit window,
and latest run per phase. A later zero-task run supersedes an older non-empty run for that phase.

Selected tasks are ordered by priority and phase, then deduplicated only by exact component, sorted
files, and title. The command passes one closed semantic object directly to
\`implementation-tasks-merge-staged\`. A real task list replaces the one owned node. An empty aggregate
preserves an existing valid node; when no node exists, TypeScript writes the explicit empty placeholder.
The model and shell never parse JSONL, assign task IDs, render Markdown, choose files, or decide the
merge transition. Any strict-read or staged-write failure stops Autoplan and preserves \`PLAN_TEMP\`,
\`PLAN_BASE\`, and the generated aggregate input path named in the error for diagnosis.`;
}
