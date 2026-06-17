/**
 * @fileoverview preamble 段:中断恢复栈(TIER2 管线成员+)。
 * 两层恢复:位置问需求夹(state),内容读产物链(plan→autoplan→scenarios),每个事实只有一个家。
 */
export function genPreambleContextRecovery(_tier: number): string {
  return `## Context Recovery

On resume or after compaction, restore work state in two layers:

1. **Position** — list requirement folders at
   \`~/.strictest-father/projects/<slug>/\` to find the active requirement.
   Each folder holds a plan.md when plan completed; an autoplan.md when
   review passed; a scenarios.md when the spec is written.

2. **Content** — for the active requirement, read the artifact chain:
   \`plan.md\` (frozen why-snapshot) → \`autoplan.md\` (review verdict +
   summary) → \`scenarios.md\` (behavior spec). Each artifact knows exactly
   one thing; there are no duplicate facts and no tombstone files.

Phase probe: \`autoplan.md\` with \`Verdict: PASS\` or \`PASS_WITH_CONCERNS\`
→ /scenarios ready. \`scenarios.md\` present → /implement ready. A
\`review-<dt>.md\` file present → the requirement is already done (closed).`;
}
