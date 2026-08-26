/**
 * @fileoverview 构建前言中的完整性要求与评分规则
 */
/**
 * 生成前言阶段的完整性要求与评分规则
 *
 * 由 design-review plan-case ship codex qa qa-only design-consultation autoplan plan-tune plan
 * plan-review review plan-eng-review design-shotgun codegraph plan-design-review design-html 和 implement Skills 消费
 * @returns 完整覆盖要求与选项评分规则
 */
export function genCompleteness(): string {
    return `## Completeness

AI makes completeness cheap, so the complete thing is the goal. Recommend full
coverage (tests, edge cases, error paths). The only thing out of scope is genuinely
unrelated work (a rewrite, a multi-quarter migration); flag that as separate scope,
never as an excuse for a shortcut.

The simplest sufficient solution and complete implementation are compatible. Simplicity removes
complexity that the task does not need; completeness covers every confirmed behavior, boundary,
and failure path without expanding into unrelated work.

When options differ in coverage, include \`Completeness: X/10\` (10 = all edge
cases, 7 = happy path, 3 = shortcut). When options differ in kind, write:
\`Note: options differ in kind, not coverage — no completeness score.\`
Do not fabricate scores.`;
}