/**
 * @fileoverview 构建工程评审阶段的并行执行建议
 */

import type {BuildContext} from ".";

// 两个宿主共用的分析要求
const ANALYSIS = "Analyze the complete current Plan's implementation steps for parallel execution opportunities.";
// 两个宿主共用的只作建议的说明
const ADVISORY_ONLY = "This is advisory only — present it in the review output;";
// 两个宿主共用的不写进 Plan 的范围和原因
const NOT_IN_PLAN = `\`## Implementation Tasks\` or any other plan.md section (a later re-run or /parax-autoplan
aggregation rewrites that section, and /parax-ship extracts its checkboxes as deliverables).`;

// Claude Code 宿主使用的并行执行建议
const CLAUDE_ADVISORY = `${ANALYSIS} This helps
the user split the build work across git worktrees (via Claude Code's Agent tool with
\`isolation: "worktree"\` or parallel workspaces). ${ADVISORY_ONLY}
do NOT write it into ${NOT_IN_PLAN}`;

// Codex 宿主使用的并行执行建议
const CODEX_ADVISORY = `${ANALYSIS} This helps
the user split the build work across separate git worktrees or parallel workspaces.
${ADVISORY_ONLY} do NOT dispatch work or write it
into ${NOT_IN_PLAN}`;

/**
 * 生成工程评审阶段的并行执行建议
 *
 * 由 plan-eng-review Skill 直接消费并在 autoplan 运行工程评审时复用
 * @param ctx 构建上下文
 * @returns 当前宿主使用的并行执行建议
 */
export function genImplementationParallelismAdvisory(ctx: BuildContext): string {
    return (ctx.hostName ?? "claude") === "codex"
        ? CODEX_ADVISORY
        : CLAUDE_ADVISORY;
}
