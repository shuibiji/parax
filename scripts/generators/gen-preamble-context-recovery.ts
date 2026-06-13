// gen-preamble-context-recovery.ts — preamble 段:中断恢复栈(TIER2 管线成员+)。
// 两层恢复:位置问台账(status),内容读产物链(design→autoplan→ledger),每个事实只有一个家。
export function genPreambleContextRecovery(_tier: number): string {
  return `## Context Recovery

On resume or after compaction, restore work state in two layers:

1. **Position** — \`bun \${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts status <slug>\` →
   reports every requirement folder's state (in-progress n/N | planned-not-split
   | closed). Corrupt lines surface as WARN, never silently swallowed.

2. **Content** — for the active requirement, read the artifact chain:
   \`design.md\` (frozen why-snapshot) → \`autoplan.md\` (review verdict +
   resolutions + split records) → \`tasks.jsonl\` (ledger rows). Each artifact
   knows exactly one thing; there are no duplicate facts and no tombstone files.

Phase probe (script, not file-reading): rows open with \`todo\` in byStatus →
/scenarios (it skips non-code tasks itself), no \`todo\` left → /implement.
\`planned-not-split\` → \`bun \${CLAUDE_PLUGIN_ROOT}/bin/sf-phase-gate.ts split <slug> <req>\`:
exit 0 → /split (verdict is in), exit 1 → /autoplan (review pending).`;
}
