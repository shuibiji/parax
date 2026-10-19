/**
 * @fileoverview 构建工程评审阶段的并行执行建议
 */

import type {BuildContext} from ".";

// Claude Code 宿主使用的并行执行建议
const CLAUDE_ADVISORY = `Analyze the complete current Plan's implementation steps for parallel execution opportunities. This helps
the user split the build work across git worktrees (via Claude Code's Agent tool with
\`isolation: "worktree"\` or parallel workspaces). This is advisory only — present it in
the review output; do NOT write it into \`## Implementation Tasks\` or any other plan.md
section (a later re-run or /autoplan aggregation rewrites that section, and /ship
extracts its checkboxes as deliverables).`;

// Codex 宿主使用的并行执行建议
const CODEX_ADVISORY = `Analyze the complete current Plan's implementation steps for parallel execution opportunities. This helps
the user split the build work across separate git worktrees or parallel workspaces.
This is advisory only — present it in the review output; do NOT dispatch work or write it
into \`## Implementation Tasks\` or any other plan.md section (a later re-run or /autoplan
aggregation rewrites that section, and /ship extracts its checkboxes as deliverables).`;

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
