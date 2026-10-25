/**
 * @fileoverview 生成二级前言里做完整和选项打分的一节
 */

import type {ExplainLevel} from "../index.ts";

/**
 * 生成做完整一节，Sol 模型用限定范围的版本，构建时简洁模式下不输出
 * @param explainLevel 构建时的简洁模式
 * @param model 构建的模型类别
 * @returns 做完整一节或空字符串
 */
export function genCompleteness(explainLevel: ExplainLevel, model?: string): string {
    if (explainLevel === "terse") {
        return "";
    }
    if (model === "gpt-5.6-sol") {
        return `## Completeness

AI makes completeness cheap, so do the complete thing inside the user's explicit task boundary. The
requested target, allowed files or systems, and acceptance criteria are the boundary. Within it,
cover the relevant tests, edge cases, and error paths. Related but unnecessary refactors, extra
hardening, cleanup, and migrations are separate scope: report them, do not implement them.

When options differ in in-scope coverage, include \`Completeness: X/10\` (10 = all relevant in-scope
edge cases, 7 = happy path, 3 = shortcut). When options differ in kind, write:
\`Note: options differ in kind, not coverage — no completeness score.\`
Do not fabricate scores or widen the boundary to raise one.`;
    }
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
