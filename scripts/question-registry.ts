/**
 * @fileoverview 维护可重复提问的稳定编号和门类型
 */

// 提问所属的业务类别
export type QuestionCategory = "approval" | "clarification" | "routing" | "cherry-pick" | "feedback-loop";

// 提问决定是否可以撤回
export type DoorType = "one-way" | "two-way";

/**
 * 可重复提问的登记项
 */
export interface QuestionDef {
    id: string;
    skill: string;
    category: QuestionCategory;
    door_type: DoorType;
    options?: string[];
    description: string;
}

// 可重复提问的生产登记表
const REGISTRY: Record<string, QuestionDef> = {
    // Plan 发布确认
    "plan-publication-approve": {
        id: "plan-publication-approve",
        skill: "plan",
        category: "approval",
        door_type: "two-way",
        options: ["accept", "revise", "restart"],
        description: "Approve the complete Plan for publication, revise it, or restart planning?",
    },
};

/**
 * 按编号读取提问登记项
 *
 * 使用自有属性检查避免把对象原型上的同名属性当作登记项
 * @param id 提问编号
 * @returns 对应的登记项或空值
 */
export function getQuestion(id: string): QuestionDef | undefined {
    return Object.hasOwn(REGISTRY, id) ? REGISTRY[id] : undefined;
}

/**
 * 返回全部提问登记项
 * @returns 全部提问登记项
 */
export function listQuestions(): readonly QuestionDef[] {
    return Object.values(REGISTRY);
}
