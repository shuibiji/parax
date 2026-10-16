/**
 * @fileoverview 构建项目计划的确定性发现与选择规则
 */

// 找不到计划时各模式采用的动作
const NO_PLAN_ACTIONS = {
    required: "`NO_PLAN` → go to the Prerequisite Skill Offer; this stage requires a plan.",
    "plan-review": "`NO_PLAN` → STOP, report that standalone Plan Review requires one existing formal Plan, and recommend `/plan`.",
    "plan-design-review": "`NO_PLAN` → STOP, report that standalone Plan Design Review requires one existing formal Plan, and recommend `/plan`.",
    choose: "`NO_PLAN` → continue to the consumer's explicit no-plan mode fork; do not assume a mode.",
    standalone: "`NO_PLAN` → continue in standalone mode; no plan-scoped checks apply.",
    skip: "`NO_PLAN` → skip this plan-file report; the run remains valid without a plan.",
} as const;

// 计划选择模式
export type PlanSelectionMode = keyof typeof NO_PLAN_ACTIONS;

/**
 * 生成计划消费阶段的确定性选择规则
 *
 * 由 plan-case ship codex qa qa-only autoplan plan-review review plan-eng-review
 * plan-design-review 和 implement Skills 在读取正式 Plan 前消费
 * @param mode 找不到计划时采用的模式
 * @param skillName 引用规则的 Skill
 * @returns 项目计划发现选择和严格读回规则
 */
export function genPlanSelectionPolicy(mode: string | undefined, skillName?: string): string {
    if (!mode || !Object.prototype.hasOwnProperty.call(NO_PLAN_ACTIONS, mode)) {
        throw new Error(`unknown plan selection mode "${mode ?? ""}"`);
    }
    const noPlan = NO_PLAN_ACTIONS[mode as PlanSelectionMode];
    // 工程评审仅在本分支没有候选时继续查找项目计划
    const projectFallback = skillName === "plan-eng-review" && mode === "required";
    const projectSelection = projectFallback ? `
if [ -z "$PLAN_FILE" ] && [ -d "$PLAN_DIR" ]; then
  _PLAN_CANDIDATES=$(find "$PLAN_DIR" -maxdepth 1 -type f -name '*--*-plan-*.md' -print) || exit $?
  PLAN_FILE=$(
    printf '%s\\n' "$_PLAN_CANDIDATES" |
      LC_ALL=C grep -E '/[^/-]+(-[^/-]+)*--[^/-]+(-[^/-]+)*-plan-[0-9]{8}-[0-9]{6}\\.md$' |
      while IFS= read -r _PLAN_CANDIDATE; do
        _PLAN_STAMP="\${_PLAN_CANDIDATE##*-plan-}"
        printf '%s\\t%s\\n' "$_PLAN_STAMP" "$_PLAN_CANDIDATE"
      done |
      LC_ALL=C sort -r |
      cut -f2- |
      while IFS= read -r _PLAN_CANDIDATE; do
        printf '%s\\n' "$_PLAN_CANDIDATE"
        break
      done
  )
fi` : "";
    const finalUse = mode === "plan-review" || mode === "plan-design-review"
        ? "Pass the same exact\n`PLAN_FILE` through every remaining phase."
        : "Pass the same exact\n`PLAN_FILE` through every remaining stage and downstream handoff.";

    return `**Select the exact project Plan once.** Apply this precedence in order:

1. If the user explicitly names a Plan path for this invocation, set \`PLAN_FILE\` to that exact path.
2. Otherwise, if this workflow already carries an exact \`PLAN_FILE\` from an upstream step or the
   current session, keep it. Do not scan again.
3. If neither path exists and the user asks for an older Plan, says the default is wrong, or asks to
   list Plans, skip the default and use the candidate-listing block below.
4. Otherwise run the deterministic default-selection block. It selects the newest canonical filename
   for the current branch, not the newest mtime${projectFallback ? ", falling back to the newest canonical project filename only when the branch has no candidate" : ""}, and then strictly reads that exact path.

Published filenames separate the author and branch with \`--\`:
\`{user}--{branch}-plan-{YYYYMMDD}-{HHMMSS}.md\`. The default matches the complete branch
segment after that separator; never infer a branch from an ambiguous author/branch boundary.

An explicit or carried path that cannot be read is an error. STOP and report it; silently replacing it
would act on a different requirement.

\`\`\`bash
# PARAX_PLAN_DEFAULT_SELECTION_BEGIN
PLAN_DIR="\${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG"
PLAN_BRANCH="\${_BRANCH:-$(git branch --show-current 2>/dev/null || true)}"
PLAN_FILE=""
if [ -n "$PLAN_BRANCH" ] && [ -d "$PLAN_DIR" ]; then
  PLAN_BRANCH_KEY=$(bun \${PARAX_ROOT}/bin/parax-slug.ts branch "$PLAN_BRANCH") || exit $?
  _PLAN_CANDIDATES=$(find "$PLAN_DIR" -maxdepth 1 -type f -name "*--$PLAN_BRANCH_KEY-plan-*.md" -print) || exit $?
  PLAN_FILE=$(
    printf '%s\\n' "$_PLAN_CANDIDATES" |
      LC_ALL=C grep -E '/[^/-]+(-[^/-]+)*--[^/-]+(-[^/-]+)*-plan-[0-9]{8}-[0-9]{6}\\.md$' |
      while IFS= read -r _PLAN_CANDIDATE; do
        _PLAN_STAMP="\${_PLAN_CANDIDATE##*-plan-}"
        printf '%s\\t%s\\n' "$_PLAN_STAMP" "$_PLAN_CANDIDATE"
      done |
      LC_ALL=C sort -r |
      cut -f2- |
      while IFS= read -r _PLAN_CANDIDATE; do
        printf '%s\\n' "$_PLAN_CANDIDATE"
        break
      done
  )
fi${projectSelection}
if [ -z "$PLAN_FILE" ]; then
  printf 'NO_PLAN\\n'
else
  PLAN_SNAPSHOT=$(bun \${PARAX_ROOT}/bin/parax-plan.ts \\
    read-published "$PLAN_FILE") || exit $?
  printf 'PLAN_SELECTED=%s\\n' "$PLAN_FILE"
  printf '%s\\n' "$PLAN_SNAPSHOT"
fi
# PARAX_PLAN_DEFAULT_SELECTION_END
\`\`\`

Interpret \`NO_PLAN\` as follows: ${noPlan}

When the default selects a Plan, tell the user the exact filename and its parsed
\`planBase.sections.problemStatement\` before continuing. This is a notice, not another approval gate.
Confirm that the parsed Problem Statement and goal match the current request or work. A filename,
branch, timestamp, or mtime is not proof of relevance.

If the user requests an older Plan, asks to list Plans, rejects the default, or the parsed goal does not
match, run this block once. It strictly parses every canonical project Plan before displaying choices:

\`\`\`bash
# PARAX_PLAN_CANDIDATE_LIST_BEGIN
PLAN_DIR="\${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG"
_PLAN_FOUND=false
if [ -d "$PLAN_DIR" ]; then
  _PLAN_CANDIDATES=$(find "$PLAN_DIR" -maxdepth 1 -type f -name '*--*-plan-*.md' -print) || exit $?
  while IFS= read -r _PLAN_CANDIDATE; do
    _PLAN_FOUND=true
    _PLAN_SNAPSHOT=$(bun \${PARAX_ROOT}/bin/parax-plan.ts \\
      read-published "$_PLAN_CANDIDATE") || exit $?
    printf 'PLAN_CANDIDATE=%s\\n' "$_PLAN_CANDIDATE"
    printf '%s\\n' "$_PLAN_SNAPSHOT"
  done < <(
    printf '%s\\n' "$_PLAN_CANDIDATES" |
      LC_ALL=C grep -E '/[^/-]+(-[^/-]+)*--[^/-]+(-[^/-]+)*-plan-[0-9]{8}-[0-9]{6}\\.md$' |
      while IFS= read -r _PLAN_CANDIDATE; do
        _PLAN_STAMP="\${_PLAN_CANDIDATE##*-plan-}"
        printf '%s\\t%s\\n' "$_PLAN_STAMP" "$_PLAN_CANDIDATE"
      done |
      LC_ALL=C sort -r |
      cut -f2-
  )
fi
if [ "$_PLAN_FOUND" = false ]; then
  printf 'NO_PLAN\\n'
fi
# PARAX_PLAN_CANDIDATE_LIST_END
\`\`\`

Show every returned exact path with its parsed \`planBase.sections.problemStatement\`. In an
interactive session ask the user which exact Plan applies. In a spawned or headless session report
BLOCKED with the candidates so the parent or user can choose. Never choose a candidate by position.

After an exact path is chosen, strictly read that selected path:

\`\`\`bash
PLAN_SNAPSHOT=$(bun \${PARAX_ROOT}/bin/parax-plan.ts \\
  read-published "$PLAN_FILE") || exit $?
printf '%s\\n' "$PLAN_SNAPSHOT"
\`\`\`

A non-zero exit means the persisted Plan is outside the canonical directory or violates its fixed
nodes, semantic body grammar, or byte contract. STOP and report the parser error; never infer missing
content or let malformed nodes influence this workflow.

Exit 0 returns one canonical JSON object with fields in this order: \`planPath\`, \`body\`,
\`planBase\`, \`failureModes\`, \`engFailureModes\`, \`implementationTasks\`, \`approvedMockups\`, \`proposedDesign\`, and \`approvedDesignDirection\`. Retain that complete object as
\`PLAN_SNAPSHOT\`, set \`PLAN_FILE\` from its exact \`planPath\`, and use only its \`body\` and typed
fields for this run. A nullable field is absent, not malformed. Do not reopen the durable file, call a
second node parser, rescan after selection, or use \`Supersedes\` to choose a Plan. ${finalUse}`;
}
