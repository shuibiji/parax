/**
 * @fileoverview 生成二级前言里遇到影响大的歧义先停下询问的一节
 */

import type {ExplainLevel} from "../index.ts";

/**
 * 生成重大歧义先停下询问的规则，构建时简洁模式下不输出
 * @param explainLevel 构建时的简洁模式
 * @returns 重大歧义一节或空字符串
 */
export function genConfusionProtocol(explainLevel: ExplainLevel): string {
    if (explainLevel === "terse") {
        return "";
    }
    return `## Confusion Protocol

For high-stakes ambiguity (architecture, data model, destructive scope, missing context), STOP. Name it in one sentence, present 2-3 options with tradeoffs, and ask. Do not use for routine coding or obvious changes.`;
}
