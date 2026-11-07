/**
 * @fileoverview 构建托管平台和基线分支探测规则
 */

// 常规开发流程使用的基线分支探测规则
const GENERIC_SECTION = `## Detect platform and base branch

Before any diff-based step, detect the git hosting platform and determine which
branch this work targets (the PR/MR target branch, or the repo's default branch
when no PR/MR exists):

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-base-branch.ts"
\`\`\`

The command tries, in order: the open PR/MR's target branch (gh/glab), the
repo's default branch (gh/glab API), \`git symbolic-ref refs/remotes/origin/HEAD\`,
\`origin/main\`, \`origin/master\`. If all fail, it falls back to \`main\`.
It prints \`PLATFORM: github|gitlab|unknown\` and \`BASE_BRANCH: <name>\`.

In every subsequent \`git diff\`, \`git log\`, \`git merge-base\`, \`git fetch\`,
\`git merge\`, and any other command that takes the base branch, substitute the
printed \`BASE_BRANCH\` wherever the instructions say "the base branch" or write
\`<base>\`.`;

// Codex 评审流程使用的基线分支探测规则
const CODEX_SECTION = `## Step 0.5 — Resolve the base branch

The review/challenge prompts diff this branch against its base, so resolve the real base
name first (do NOT leave \`<base>\` literal — an unresolved base makes \`merge-base\` empty and
the diff, and therefore the review gate, meaningless):

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-base-branch.ts"
\`\`\`

The command tries the open PR/MR's target branch (gh/glab), the repo's default branch,
then git-native inference (\`origin/HEAD\` → \`origin/main\` → \`origin/master\`), and falls
back to \`main\` if nothing resolves. Substitute the printed \`BASE_BRANCH\` for \`<base>\`
everywhere in the prompts below.`;

/**
 * 生成工作流开始阶段的基线分支探测规则
 *
 * 由 implement plan-design-review review ship 和 codex Skills 在差异检查前消费
 * @param skillName Skill 名称
 * @returns 当前 Skill 的基线分支探测规则
 */
export function genBaseBranchDetect(skillName: string): string {
    if (skillName === "codex") {
        return CODEX_SECTION;
    }
    return GENERIC_SECTION;
}
