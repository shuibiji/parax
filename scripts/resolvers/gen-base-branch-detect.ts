/**
 * @fileoverview 构建托管平台和基线分支探测规则
 */

// 托管平台和 Git 引用共用的基线查找顺序
const LOOKUP_ORDER = `On GitHub or GitLab, the command asks the hosting CLI (gh/glab) for the current
PR/MR's target branch. If it gets no target, it asks for the repo's default branch.
If the platform is unknown or neither lookup returns a branch, it tries
\`git symbolic-ref refs/remotes/origin/HEAD\`, \`origin/main\` (\`refs/remotes/origin/main\`),
then \`origin/master\` (\`refs/remotes/origin/master\`). Only if all probes fail does it
print \`BASE_SOURCE: fallback\` on stderr. A detected \`main\` has no fallback marker.`;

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
when only the remote-tracking ref exists. Spell that ref as \`refs/remotes/origin/<base>\`
in Git commands so a tag with the same short name cannot override it.`;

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

${LOOKUP_ORDER}
If all fail, it falls back to \`main\`.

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
    if (skillName === "review") {
        return `${GENERIC_SECTION}
Only treat \`main\` as a fallback when stderr includes \`BASE_SOURCE: fallback\`.
If Step 0 selects \`status.base\`, set \`BASE_BRANCH\` to that selection for fetch,
merge-base and version advice.`;
    }
    return GENERIC_SECTION;
}
