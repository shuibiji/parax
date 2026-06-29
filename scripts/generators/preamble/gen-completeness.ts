/**
 * @fileoverview preamble 段:穷尽原则(TIER2 管线成员+)。
 * 对齐上游 generateCompletenessSection,去掉了 ETHOS 引用。
 */
export function genCompleteness(): string {
  return `## Completeness

AI makes completeness cheap, so the complete thing is the goal. Recommend full
coverage (tests, edge cases, error paths). The only thing out of scope is genuinely
unrelated work; flag that as separate scope, never as an excuse for a shortcut.

When options differ in coverage, include \`Completeness: X/10\` (10 = all edge
cases, 7 = happy path, 3 = shortcut). When options differ in kind, write:
\`Note: options differ in kind, not coverage — no completeness score.\`
Do not fabricate scores.`;
}