/**
 * @fileoverview 构建托管平台和基线分支探测规则
 */

// 常规开发流程使用的基线分支探测规则
const GENERIC_SECTION = `## Detect platform and base branch

Before the first diff-based step, identify the Git hosting platform and the base branch:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-base-branch.ts"
\`\`\`

On GitHub or GitLab, the command asks the hosting CLI (gh/glab) for the current
PR/MR's target branch. If it gets no target, it asks for the repo's default branch.
If the platform is unknown or neither lookup returns a branch, it tries
\`git symbolic-ref refs/remotes/origin/HEAD\`, \`origin/main\`, then \`origin/master\`.
If all fail, it falls back to \`main\`.
It prints \`PLATFORM: github|gitlab|unknown\` and \`BASE_BRANCH: <name>\`.

In every subsequent \`git diff\`, \`git log\`, \`git merge-base\`, \`git fetch\`,
\`git merge\`, and any other command that takes the base branch, substitute the
printed \`BASE_BRANCH\` wherever the instructions say "the base branch" or write
\`<base>\`.`;

// Codex 评审流程使用的基线分支探测规则
const CODEX_SECTION = `## Step 0.5 — Resolve the base branch

Run the detector to find the default base branch:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-base-branch.ts"
\`\`\`

The command looks up the current PR/MR's target branch with the hosting CLI (gh/glab).
If it gets no target, it asks for the repo's default branch. If the platform is unknown
or neither lookup returns a branch, it tries \`origin/HEAD\`, \`origin/main\`, then
\`origin/master\`. If all fail, it falls back to \`main\`.

When a prompt uses the default base, substitute the printed \`BASE_BRANCH\` for \`<base>\`.
If Git cannot resolve that base, it cannot compare the branches.`;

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
