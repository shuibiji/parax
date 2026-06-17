/**
 * @fileoverview preamble 段:中断恢复(TIER2 管线成员+)。
 * 状态即"文件夹 + git",无登记簿:定位靠最新需求夹,阶段靠看夹里产物 + git 提交。
 */
export function genPreambleContextRecovery(_tier: number): string {
  return `## Context Recovery

On resume or after compaction, restore work state from the filesystem — state is
the requirement folder + git, never a separate registry:

1. **Which requirement** — \`bun \${CLAUDE_PLUGIN_ROOT}/bin/requirement.ts latest <slug>\`
   → the current requirement (latest by datetime). Empty = nothing in flight.

2. **What phase** — look at that requirement's folder + git:
   - \`plan.md\` → planned (frozen why-snapshot).
   - an \`autoplan-<dt>.md\` / \`plan-review-<dt>.md\` with \`Verdict: PASS\` (or PASS_WITH_CONCERNS) → reviewed; /scenarios or /implement ready.
   - \`scenarios.md\` → behaviour spec written; /implement ready.
   - \`[<req-id>]\` commits on the branch (\`git log --grep\`) → implementation under way.
   - a \`review-<dt>.md\` file → reviewed and closed (done).`;
}
