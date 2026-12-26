/**
 * @fileoverview 构建工程评审阶段的并行执行建议
 */

import type {BuildContext} from ".";

/**
 * 为 plan-eng-review 生成并行建议，autoplan 运行工程评审时也用这段说明
 * @param ctx 构建上下文
 * @returns 当前宿主使用的并行执行建议
 */
export function genImplementationParallelismAdvisory(ctx: BuildContext): string {
    const agy = ctx.hostName === "agy";
    let workspaces: string;
    if (agy) {
        workspaces = "parallel workspaces with AGY subagents (`invoke_subagent`)";
    } else if (ctx.hostName === "codex") {
        workspaces = "separate git worktrees or parallel workspaces";
    } else {
        workspaces = "git worktrees (using Claude Code's Agent tool with `isolation: \"worktree\"`) or parallel workspaces";
    }
    return `Analyze the complete current Plan's implementation steps for parallel execution opportunities.
Show how the user could split the build work across ${workspaces}.
This is advisory only. Present it in the review output; do NOT ${agy || ctx.hostName === "codex" ? "dispatch work or " : ""}write it
into \`## Implementation Tasks\` or any other section of the selected Plan.
Rerunning the review or aggregating tasks with /parax-autoplan rewrites \`## Implementation Tasks\`.
/parax-ship reads that section to identify work due on this branch.`;
}
