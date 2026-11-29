/**
 * @fileoverview 生成二级前言里做完整和选项打分的一节
 */

/**
 * 按模型生成二级前言的完整度指引
 * @param model 构建的模型类别
 * @returns 完整度指引
 */
export function genCompleteness(model?: string): string {
    if (model === "gpt-5.6-sol") {
        return `## Completeness

AI makes completeness cheap, so do the complete thing inside the user's explicit task boundary. The
requested target, allowed files or systems, and acceptance criteria are the boundary. Within it,
cover the relevant tests, edge cases, and error paths. Skip checks and fallbacks for imagined failures.
Related but unnecessary refactors, extra hardening, cleanup, and migrations are separate scope:
report them, do not implement them.

When options differ in in-scope coverage, include \`Completeness: X/10\` (10 = all relevant in-scope
edge cases, 7 = happy path, 3 = shortcut). When options differ in kind, write:
\`Note: options differ in kind, not coverage — no completeness score.\`
Do not fabricate scores or widen the boundary to raise one.`;
    }
    return `## Completeness

AI makes completeness cheap. Use the simplest solution that covers every confirmed behavior,
edge case, and error path within the agreed scope, and test them all.
Skip checks and fallbacks for imagined failures.
Report out-of-scope work, such as a rewrite or migration, without implementing it.

When options differ in coverage, include \`Completeness: X/10\` (10 = all edge
cases, 7 = happy path, 3 = shortcut). When options differ in kind, write:
\`Note: options differ in kind, not coverage — no completeness score.\`
Do not fabricate scores.`;
}
