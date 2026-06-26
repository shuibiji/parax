/**
 * @fileoverview preamble 段:中断恢复(TIER2 管线成员+)。
 * 定位靠最新需求夹,阶段靠夹里产物 + git 提交;闭环判定读判决台账(journal-status.ts 的 review 记录),
 * 不靠 review-*.md 在不在(那是给人看的报告;计划评审不产此文件——结果在 journal + plan.md \`## REVIEW REPORT\`)。
 */
export function genPreambleContextRecovery(_tier: number): string {
  return `## Context Recovery

On resume or after compaction, restore work state from the filesystem — state is
the plan folder + git, never a separate registry:

1. **Which plan** — \`bun \${CLAUDE_PLUGIN_ROOT}/bin/tenet-plan-current.ts <slug> "$(git branch --show-current)"\`
   → the current plan on the branch you are on. Empty = nothing in flight here.
   (Note: a detached HEAD also returns empty — plans are branch-keyed. If
   \`git branch --show-current\` is empty, warn the user to switch to a branch.)

2. **What phase** — look at that plan's folder + git:
   - \`plan.md\` → planned (locked why-snapshot).
   - plan.md has \`## REVIEW REPORT\` section with PASS verdict → reviewed; /scenarios or /implement ready.
   - \`scenarios.md\` → behaviour spec written; /implement ready.
   - \`[<plan-id>]\` commits on the branch (\`git log --grep\`) → implementation under way.
   - \`latestCodeReviewClean: true\` in the ledger (\`bun \${CLAUDE_PLUGIN_ROOT}/bin/tenet-journal-status.ts <plan-dir>\`)
     → reviewed and closed (done); a clean-but-contradictory review row does NOT count.
     The \`review-<dt>.md\` written alongside is its human report.`;
}
