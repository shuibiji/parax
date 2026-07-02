/**
 * @fileoverview 基线分支探测段——注入到所有做分支级 diff 的 skill。
 * 正文任何 `git diff`/`git log`/`git merge-base` 都相对基线算;这段在动手前先把
 * 平台和基线分支探测出来,后文出现 <base> 的地方一律代入探测结果。
 * 探测链在 bin/parax-base-branch.ts 里,这里只注入调用与代入规则。
 */
export function genBaseBranchDetect(): string {
    return `## Detect platform and base branch

Before any diff-based step, detect the git hosting platform and determine which
branch this work targets (the PR/MR target branch, or the repo's default branch
when no PR/MR exists):

\`\`\`bash
bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-base-branch.ts
\`\`\`

The command tries, in order: the open PR/MR's target branch (gh/glab), the
repo's default branch (gh/glab API), \`git symbolic-ref refs/remotes/origin/HEAD\`,
\`origin/main\`, \`origin/master\`. If all fail, it falls back to \`main\`.
It prints \`PLATFORM: github|gitlab|unknown\` and \`BASE_BRANCH: <name>\`.

In every subsequent \`git diff\`, \`git log\`, \`git merge-base\`, \`git fetch\`,
\`git merge\`, PR/MR creation command, and any other command that takes the
base branch, substitute the printed \`BASE_BRANCH\` wherever the instructions
say "the base branch" or write \`<base>\`. Keep \`PLATFORM\` for any later step
that talks to the hosting platform (gh/glab).`;
}
