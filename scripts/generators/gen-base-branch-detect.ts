/**
 * @fileoverview 主干分支探测段(注入文本)。
 *
 * 好几个 skill 要跑"这条分支相对主干改了什么"(git diff / merge-base),
 * 但主干不一定叫 main——可能叫 master,开着 PR/MR 时还应该用它的目标
 * 分支;名字猜错,整个 diff 就是错的。这段让 skill 动手前先跑一次
 * bin/parax-base-branch.ts 探测平台和主干名(探测链在那个 bin 里),
 * 并立下代入规则:后文写 <base> 的地方,一律换成探测结果。
 *
 * 消费方:
 * - plan / implement / review — 本文件({{BASE_BRANCH_DETECT}})
 * - codex                     — 不走本文件;模板内手写同一条 bin 调用
 * - 只审文档、不比分支差异的 skill 不带这段(探测了也没人消费)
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
