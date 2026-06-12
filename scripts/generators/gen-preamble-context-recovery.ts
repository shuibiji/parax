// gen-preamble-context-recovery.ts — preamble 段:中断恢复栈(TIER2 管线成员+)。
export function genPreambleContextRecovery(): string {
  return "Context recovery: on resume, run `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-tasks.ts status <slug>` for position, then read the requirement folder's artifact chain (design.md / autoplan.md / tasks.jsonl) for content. AskUserQuestion = decision brief.";
}
