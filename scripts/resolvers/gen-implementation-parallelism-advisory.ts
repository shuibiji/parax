import type {BuildContext} from "./index.ts";

const CLAUDE_ADVISORY = `Analyze the Implementation Tasks above for parallel execution opportunities. This helps
the user split the build work across git worktrees (via Claude Code's Agent tool with
\`isolation: "worktree"\` or parallel workspaces). This is advisory only — present it in
the review output; do NOT write it into \`## Implementation Tasks\` or any other plan.md
section (a later re-run or /autoplan aggregation rewrites that section, and /ship
extracts its checkboxes as deliverables).`;

const CODEX_ADVISORY = `Analyze the Implementation Tasks above for parallel execution opportunities. This helps
the user split the build work across separate git worktrees or parallel workspaces.
This is advisory only — present it in the review output; do NOT dispatch work or write it
into \`## Implementation Tasks\` or any other plan.md section (a later re-run or /autoplan
aggregation rewrites that section, and /ship extracts its checkboxes as deliverables).`;

export function genImplementationParallelismAdvisory(ctx: BuildContext): string {
    return (ctx.hostName ?? "claude") === "codex"
        ? CODEX_ADVISORY
        : CLAUDE_ADVISORY;
}
