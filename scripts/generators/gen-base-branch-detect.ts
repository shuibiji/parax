/**
 * @fileoverview 主干分支探测段(注入文本),按 skill 出变体。
 *
 * 好几个 skill 要跑"这条分支相对主干改了什么"(git diff / merge-base),
 * 但主干不一定叫 main——可能叫 master,开着 PR/MR 时还应该用它的目标
 * 分支;名字猜错,整个 diff 就是错的。下面两段文字都让 skill 动手前先跑
 * bin/parax-base-branch.ts 探测平台和主干名(探测链住在那个 bin 里),
 * 并立下代入规则:后文写 <base> 的地方,一律换成探测结果。
 *
 * 消费方(模板写 {{BASE_BRANCH_DETECT}},构建时替换成对应的探测段):
 * - plan / implement / review — GENERIC_SECTION
 * - codex                     — CODEX_SECTION
 * - 只审文档、不比分支差异的 skill 不带这段(探测了也没人消费)
 */

/**
 * plan、implement、review 里的探测段。
 * 讲清探测顺序(PR/MR 目标 → 平台 API 默认分支 → 本地推断 → 兜底 main),
 * 输出 PLATFORM 和 BASE_BRANCH 两行;代入规则铺到后文所有
 * git diff / log / merge-base / fetch / merge 和建 PR 的命令上。
 */
const GENERIC_SECTION = `## Detect platform and base branch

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

/**
 * codex 里的探测段。同一条 bin 调用,三处贴身差异:
 * 标题用它自己的步骤号(Step 0.5);开头点明它的利害——<base> 不解析,
 * merge-base 就为空,评审门等于白跑;末尾多一句它独有的用法:
 * 用户可以用 /codex review --base <名字> 显式指定,压过探测结果。
 */
const CODEX_SECTION = `## Step 0.5 — Resolve the base branch

The review/challenge prompts diff this branch against its base, so resolve the real base
name first (do NOT leave \`<base>\` literal — an unresolved base makes \`merge-base\` empty and
the diff, and therefore the review gate, meaningless):

\`\`\`bash
bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-base-branch.ts
\`\`\`

The command tries the open PR/MR's target branch (gh/glab), the repo's default branch,
then git-native inference (\`origin/HEAD\` → \`origin/main\` → \`origin/master\`), and falls
back to \`main\` if nothing resolves. Substitute the printed \`BASE_BRANCH\` for \`<base>\`
everywhere in the prompts below. The user can always override with an explicit base
(e.g. \`/codex review --base <name>\`).`;

export function genBaseBranchDetect(skillName: string): string {
    if (skillName === "codex") {
        return CODEX_SECTION;
    }
    return GENERIC_SECTION;
}
