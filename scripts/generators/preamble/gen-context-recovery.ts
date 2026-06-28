/**
 * @fileoverview preamble 段:中断恢复(TIER2 管线成员+)。
 * 定位靠最新需求夹,阶段靠夹里产物 + git 提交;闭环判定读判决台账(reviews.jsonl 的 review 记录),
 * 不靠 review-*.md 在不在(那是给人看的报告;计划评审不产此文件——结果在 台账 + plan.md \`## REVIEW REPORT\`)。
 */
export function genPreambleContextRecovery(_tier: number): string {
  return `## Context Recovery

On resume or after compaction, restore work state from the filesystem — state is
the plan files + git, never a separate registry:

1. **Which plan** —
   \`branch_raw=$(git branch --show-current)\`
   If empty (detached HEAD): warn the user, STOP — plans are branch-keyed.
   Otherwise, sanitize and grep for plans keyed to this branch:
   \`branch_safe=$(bun -e "const {sanitizeBranch}=require('\${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts');process.stdout.write(sanitizeBranch(process.argv[1]||''))" "$branch_raw")\`
   \`ls -t ~/.parax/projects/<slug>/*-plan-*.md 2>/dev/null | grep -E -- "-\${branch_safe}-plan-[0-9]{8}-[0-9]{6}\\.md$" | head -1\`
   → the current plan on the branch you are on. \`grep -E\` anchors on the sanitized
   branch name + a \`YYYYMMDD-HHMMSS\` datestamp, which filters to THIS branch AND
   naturally excludes \`{branch_safe}-case.md\` files. Empty = nothing in flight here.

2. **What phase** — look at that plan's files + git:
   - \`plan.md\` → planned (locked why-snapshot).
`;
}