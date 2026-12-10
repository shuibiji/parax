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

// 正式 Plan 文件名的筛选规则
const CANONICAL_PLAN_NAME = "'/[A-Za-z0-9._]+(-[A-Za-z0-9._]+)*--[a-z0-9]+(-[a-z0-9]+)*-plan-[0-9]{8}-[0-9]{6}\\.md$'";

// 定位当前项目的正式 Plan 目录
const PLAN_DIRECTORY = 'PLAN_DIR="${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG"';

// 从候选清单里取修改时间最新的正式 Plan，修改时间相同时取完整路径靠后的一份
const NEWEST_CANONICAL_PLAN = `PLAN_FILE=$(
    printf '%s\\n' "$_PLAN_CANDIDATES" |
      LC_ALL=C grep -E ${CANONICAL_PLAN_NAME} |
      LC_ALL=C sort -r |
      {
        _PLAN_NEWEST=""
        while IFS= read -r _PLAN_CANDIDATE; do
          if [ -z "$_PLAN_NEWEST" ] || [ "$_PLAN_CANDIDATE" -nt "$_PLAN_NEWEST" ]; then
            _PLAN_NEWEST="$_PLAN_CANDIDATE"
          fi
        done
        printf '%s\\n' "$_PLAN_NEWEST"
      }
  )`;

/**
 * 生成计划消费阶段的确定性选择规则
 *
 * 供需要读取正式 Plan 的入口选定本轮使用的文件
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

    const selection = mode === "explicit" ? `Use the exact target explicitly authorized for writeback. If none was named, list the candidates below and ask which Plan to use. Never use a carried path without authorization.

${noPlan}` : `If the consumer allows standalone work and the user has explicitly chosen to complete this task
from direct requirements or an exact non-Plan source, use that consumer's existing standalone branch
and inputs. Do not run Plan discovery for that choice. An already adopted primary Plan remains
binding for its task when the user supplies supplementary non-Plan material; consume that material
through the consumer's existing input rules. If the user explicitly changes the requirement source,
follow the consumer's existing source-change rules. Dedicated Plan review and orchestration still
require a formal Plan.

**Select the exact project Plan once.** For work that needs Plan selection, apply this precedence in order:

1. If the user explicitly names a Plan path for this invocation, set \`PLAN_FILE\` to that exact path.
2. Otherwise, if the user asks to list Plans, says the selected or carried Plan is not the right one, or
   asks for an older Plan, use the candidate-listing block below, even when this workflow already
   carries a path.
3. Otherwise, if this workflow already carries an exact \`PLAN_FILE\` from an upstream step or the
   current session, keep it. Do not scan again.
4. Otherwise run the deterministic default-selection block. It selects the most recently modified
   canonical Plan for the current branch; when the branch has none, the most recently modified
   canonical Plan in the whole project. Equal modification times go to the later full path. It then
   strictly reads that exact path.

Published filenames separate the author and branch with \`--\`:
\`{user}--{branch}-plan-{YYYYMMDD}-{HHMMSS}.md\`. The branch search matches the complete branch
segment after that separator; never infer a branch from an ambiguous author/branch boundary.

An explicit or carried path that cannot be read is an error. Follow the failure handling below;
silently replacing it would act on a different requirement.

\`\`\`bash
# PARAX_PLAN_DEFAULT_SELECTION_BEGIN
${PLAN_DIRECTORY}
PLAN_BRANCH="\${_BRANCH:-}"
if [ -z "$PLAN_BRANCH" ] && PLAN_BRANCH=$(git branch --show-current 2>/dev/null); then
  PLAN_BRANCH="\${PLAN_BRANCH:-HEAD}"
fi
PLAN_FILE=""
if [ -n "$PLAN_BRANCH" ] && [ -e "$PLAN_DIR" ]; then
  PLAN_BRANCH_KEY=$(bun "\${PARAX_ROOT}/bin/parax-slug.ts" branch "$PLAN_BRANCH") || exit $?
  _PLAN_CANDIDATES=$(find "$PLAN_DIR/" -maxdepth 1 -type f -name "*--$PLAN_BRANCH_KEY-plan-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9].md" -print) || exit $?
  ${NEWEST_CANONICAL_PLAN}
fi
if [ -z "$PLAN_FILE" ] && [ -e "$PLAN_DIR" ]; then
  _PLAN_CANDIDATES=$(find "$PLAN_DIR/" -maxdepth 1 -type f -name '*--*-plan-*.md' -print) || exit $?
  ${NEWEST_CANONICAL_PLAN}
fi
if [ -z "$PLAN_FILE" ]; then
  printf 'NO_PLAN\\n'
else
  PLAN_SNAPSHOT=$(bun "\${PARAX_ROOT}/bin/parax-plan.ts" \\
    read-published "$PLAN_FILE") || {
    _PLAN_READ_EXIT=$?
    printf 'Plan read failed: %s\\n' "$PLAN_FILE" >&2
    exit "$_PLAN_READ_EXIT"
  }
  printf 'PLAN_SELECTED=%s\\n' "$PLAN_FILE"
  printf '%s\\n' "$PLAN_SNAPSHOT"
fi
# PARAX_PLAN_DEFAULT_SELECTION_END
\`\`\`

The mode's no-plan action preserves this task's required inputs. The standalone and skip exits apply
only when this task may proceed without a Plan. If this task explicitly requires a Plan and none is
available, stop only its Plan-dependent steps. Continue other independent work.

${noPlan}

When the default selects a Plan, check it before telling the user about it.
Confirm that the parsed Problem Statement and goal match the current request or work. A filename,
branch, timestamp, or mtime is not proof of relevance. If they match, tell the user the exact filename
and its parsed \`planBase.sections.problemStatement\` before continuing. This is a notice, not another
approval gate. If they do not match, treat the result as \`NO_PLAN\` and follow the no-plan action
above; do not open the candidate list.`;

    return `${selection}

${mode === "explicit" ? "When no target was authorized" : "When step 2 applies"}, run this block once. It strictly parses every canonical project Plan before
displaying choices:

\`\`\`bash
# PARAX_PLAN_CANDIDATE_LIST_BEGIN
${PLAN_DIRECTORY}
_PLAN_FOUND=false
_PLAN_READ_EXIT=""
if [ -e "$PLAN_DIR" ]; then
  _PLAN_CANDIDATES=$(find "$PLAN_DIR/" -maxdepth 1 -type f -name '*--*-plan-*.md' -print) || exit $?
  while IFS= read -r _PLAN_CANDIDATE; do
    _PLAN_SNAPSHOT=$(bun "\${PARAX_ROOT}/bin/parax-plan.ts" \\
      read-published "$_PLAN_CANDIDATE") || {
      _PLAN_READ_EXIT="\${_PLAN_READ_EXIT:-$?}"
      printf 'Plan read failed: %s\\n' "$_PLAN_CANDIDATE" >&2
      continue
    }
    _PLAN_FOUND=true
    printf 'PLAN_CANDIDATE=%s\\n' "$_PLAN_CANDIDATE"
    bun -e '
      const {planPath, planBase: {sections: {problemStatement}}} = await Bun.stdin.json();
      console.log(JSON.stringify({planPath, planBase: {sections: {problemStatement}}}));
    ' <<< "$_PLAN_SNAPSHOT" || exit $?
  done < <(
    printf '%s\\n' "$_PLAN_CANDIDATES" |
      LC_ALL=C grep -E ${CANONICAL_PLAN_NAME} |
      while IFS= read -r _PLAN_CANDIDATE; do
        _PLAN_STAMP="\${_PLAN_CANDIDATE##*-plan-}"
        printf '%s\\t%s\\n' "$_PLAN_STAMP" "$_PLAN_CANDIDATE"
      done |
      LC_ALL=C sort -r |
      cut -f2-
  )
fi
if [ "$_PLAN_FOUND" = false ]; then
  if [ -n "$_PLAN_READ_EXIT" ]; then
    exit "$_PLAN_READ_EXIT"
  fi
  printf 'NO_PLAN\\n'
fi
# PARAX_PLAN_CANDIDATE_LIST_END
\`\`\`

Report the path and diagnostic for each Plan that failed to read. If other Plans were read successfully,
show those choices even when there were read errors. If directory enumeration fails or every candidate
fails to read, follow the failure handling below. If the block returns \`NO_PLAN\`, follow this mode's
no-plan action above.

For a successful, nonempty list, show each exact path with its parsed \`planBase.sections.problemStatement\`
and ask the user which Plan to use. Set \`PLAN_FILE\` to the path they choose.
Never choose a candidate by position, modification time, or \`Supersedes\`.

${mode === "explicit" ? "For the authorized path or the chosen candidate, strictly read that path with the block below." : `For an explicit path, a carried path, or a path chosen from the candidate list, strictly read that path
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
A non-zero exit ends that query or read. Report the actual diagnostic and failing path; preserve
the non-zero result. Discard partial paths from a failed directory scan and malformed content. Do not relabel errors
as \`NO_PLAN\` or automatically select another Plan.
- If the Plan is optional material, skip it and continue the consumer's existing independent work.
  Ask only for missing information needed to carry out the direct request.
- If the Plan is required for the current work, stop only the steps that depend on it and continue
  independent work. Preserve the confirmed requirement and exact target. A read failure does not
  release an already adopted primary Plan's requirement.
Apply this rule to explicit paths, upstream handoffs and default discovery alike.

For independent work that has not adopted a Plan, use the consumer's existing empty path, null or
none fields and skip Plan-dependent checks, reports and writebacks. Keep the failing path in the
diagnostic only; it is not a usable Plan binding.

Only retain a snapshot for the Plan this task adopts.
Each successful \`read-published\` call returns one canonical JSON snapshot. Retain that complete object as
\`PLAN_SNAPSHOT\`, set \`PLAN_FILE\` from its exact \`planPath\`, and use only its \`body\` and typed
fields for this run. If an optional field is \`null\`, it has no content. Do not reopen the durable file, call a
second node parser, rescan after selection, or use \`Supersedes\` to choose a Plan. ${finalUse}`;
}
