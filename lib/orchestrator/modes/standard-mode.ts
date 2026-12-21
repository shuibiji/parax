/**
 * @fileoverview 选择标准档入口，判断当前步骤是否由单路执行器独立完成
 */
import {JOB_SKILLS, type JobSkill, type WorkflowMode} from "../runtime/types";

/**
 * 校验标准档入口，未指定技能时从规划开始
 * @param skill 命令行指定的技能名
 */
export function standardSkill(skill = "plan"): JobSkill | undefined {
    return JOB_SKILLS.find(name => name === skill);
}

/**
 * 标准档只执行一步，两个自动档的子步结束后交回父控
 * @param mode 当前任务的工作流模式
 */
export function isSingleStep(mode: WorkflowMode): boolean {
    return mode !== "guided";
}
