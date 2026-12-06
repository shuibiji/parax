/**
 * @fileoverview 构建托管平台和基线分支探测规则
 */

// 托管平台和 Git 引用共用的基线查找顺序
const LOOKUP_ORDER = `On GitHub or GitLab, the command asks the hosting CLI (gh/glab) for the current
PR/MR's target branch. If it gets no target, it asks for the repo's default branch.
If the platform is unknown or neither lookup returns a branch, it tries
\`git symbolic-ref refs/remotes/origin/HEAD\`, \`origin/main\`, then \`origin/master\`.`;

// 常规开发流程使用的基线分支探测规则
const GENERIC_SECTION = `## Detect platform and base branch

Before the first diff-based step, identify the Git hosting platform and the base branch:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-base-branch.ts"
\`\`\`

${LOOKUP_ORDER}
If all fail, it falls back to \`main\`.
It prints \`PLATFORM: github|gitlab|unknown\` and \`BASE_BRANCH: <name>\`.

\`BASE_BRANCH\` is the bare branch name. In \`git fetch origin <base>\` and other
commands that take a branch name, substitute the printed \`BASE_BRANCH\` for \`<base>\`.
If a command already uses \`origin/<base>\`, replace only \`<base>\`. For local
\`git diff\`, \`git log\`, \`git merge-base\`, and \`git merge\`, use \`origin/<base>\`
when only the remote-tracking ref exists.`;

// Ship 预检在实际交付分支上使用的基线探测规则
const SHIP_SECTION = `### Detect platform and base branch

Use the validated \`status.base\` from this pre-flight as \`SHIP_POLICY_BASE\`:

\`\`\`bash
bun "\${PARAX_ROOT}/bin/parax-base-branch.ts" --fallback-base "$SHIP_POLICY_BASE"
\`\`\`

${LOOKUP_ORDER}
If all fail, it uses the branch passed with \`--fallback-base\`.
Use the printed \`PLATFORM\` for delivery. Where a delivery step takes a branch name,
substitute the printed \`BASE_BRANCH\` for \`<base>\`. For Git comparisons, use the ref specified in Step 1.`;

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
 * 供引用 {{BASE_BRANCH_DETECT}} 的 Skill 在首次比较代码改动前使用
 * @param skillName Skill 名称
 * @returns 当前 Skill 的基线分支探测规则
 */
export function genBaseBranchDetect(skillName: string): string {
    if (skillName === "codex") {
        return CODEX_SECTION;
    }
    if (skillName === "ship") {
        return SHIP_SECTION;
    }
    return GENERIC_SECTION;
}
