/**
 * @fileoverview 生成二级前言里长会话的进度小结和原地打转时停下的一节
 */

/**
 * 生成长会话的进度小结和停止循环指引
 * @param skillName 当前 Skill 名称
 * @returns 长会话指引
 */
export function genContextHealth(skillName: string): string {
    const save = skillName === "context-save" ? "" : ", or saving progress with `/parax-context-save`";
    return `## Context Health (soft directive)

During long-running skill sessions, periodically write a brief \`[PROGRESS]\` summary: done, next, surprises.

If you are looping on the same diagnostic, same file, or failed fix variants, STOP and reassess. Consider handing the decision to the user or to the session that started this task${save}. Progress summaries must NEVER mutate git state.`;
}
