/**
 * @fileoverview 生成二级前言里长会话的进度小结和原地打转时停下的一节
 */

import type {ExplainLevel} from "../index.ts";

/**
 * 生成长会话健康一节，构建时简洁模式下不输出
 * @param explainLevel 构建时的简洁模式
 * @returns 长会话健康一节或空字符串
 */
export function genContextHealth(explainLevel: ExplainLevel): string {
    if (explainLevel === "terse") {
        return "";
    }
    return `## Context Health (soft directive)

During long-running skill sessions, periodically write a brief \`[PROGRESS]\` summary: done, next, surprises.

If you are looping on the same diagnostic, same file, or failed fix variants, STOP and reassess. Consider handing the decision to the user or to the session that started this task, or saving progress with \`/parax-context-save\`. Progress summaries must NEVER mutate git state.`;
}
