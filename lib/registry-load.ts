/**
 * @fileoverview 安全加载问题登记表并在失败时降级
 */

import type {QuestionDef} from "../scripts/question-registry.ts";

/**
 * 按编号查找问题定义
 */
export type QuestionLookup = (id: string) => QuestionDef | undefined;

// 问题登记表模块地址
const REGISTRY_URL = new URL("../scripts/question-registry.ts", import.meta.url).href;
/**
 * 在登记表不可用时返回空查询结果
 * @returns 未登记结果
 */
const NOTHING_REGISTERED: QuestionLookup = () => undefined;

// 当前进程缓存的查找函数
let cached: QuestionLookup | null = null;

/**
 * 加载并缓存问题登记表查找函数
 * @param onError 加载失败时的错误回调
 * @returns 可用的查找函数或空查找函数
 */
export async function loadQuestionLookup(
    onError?: (message: string) => void,
): Promise<QuestionLookup> {
    if (cached) {
        return cached;
    }
    try {
        const module = (await import(REGISTRY_URL)) as {getQuestion?: QuestionLookup};
        if (typeof module.getQuestion !== "function") {
            onError?.("question-registry loaded but getQuestion is missing");
            cached = NOTHING_REGISTERED;
            return cached;
        }
        cached = module.getQuestion;
        return cached;
    } catch (error) {
        onError?.(`question-registry unavailable: ${(error as Error).message}`);
        cached = NOTHING_REGISTERED;
        return cached;
    }
}
