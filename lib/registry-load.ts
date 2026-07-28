/**
 * @fileoverview 给钩子用的花名册加载器:读不到就当查不到,绝不把钩子拖垮。
 *
 * 钩子跑在用户会话的关键路径上,挂掉会卡住提问。花名册是常改的数据表——加问题、
 * 调门型都动它——所以必须假设它有可能正处于写坏的状态。
 *
 * 顶层 import 不行:模块解析失败发生在 main() 之前,钩子自己的 try/catch 接不到,
 * 进程直接非零退出。改成在 main() 里动态 import 并捕获,失败就返回一个"什么都
 * 查不到"的查表函数——偏好钩子据此放行照常弹窗,日志钩子据此保留界面原文。
 *
 * 用真的 import 而不是正则扒源码:引号风格、把选项抽成常量、展开表达式都是合法
 * 写法,正则每种都得单独适配,漏一种就静默失效(登记项凭空消失、键扒不到),
 * 而且不报错。交给 TypeScript 自己解析,这类差异一次性消失。
 */
import type {QuestionDef} from "../scripts/question-registry.ts";

/** 查不到就返回 undefined 的查表函数,与 question-registry 的 getQuestion 同形。 */
export type QuestionLookup = (id: string) => QuestionDef | undefined;

const REGISTRY_URL = new URL("../scripts/question-registry.ts", import.meta.url).href;

/** 花名册坏掉或缺失时的替身:每个编号都查不到。 */
const NOTHING_REGISTERED: QuestionLookup = () => undefined;

let cached: QuestionLookup | null = null;

/**
 * 取花名册查表函数。同一进程内只加载一次。
 * @param onError 加载失败时的回调,用于把原因写进钩子错误日志
 */
export async function loadQuestionLookup(
    onError?: (message: string) => void,
): Promise<QuestionLookup> {
    if (cached) {
        return cached;
    }
    try {
        const mod = (await import(REGISTRY_URL)) as {getQuestion?: QuestionLookup};
        if (typeof mod.getQuestion !== "function") {
            onError?.("question-registry loaded but getQuestion is missing");
            cached = NOTHING_REGISTERED;
            return cached;
        }
        cached = mod.getQuestion;
        return cached;
    } catch (e) {
        onError?.(`question-registry unavailable: ${(e as Error).message}`);
        cached = NOTHING_REGISTERED;
        return cached;
    }
}
