/**
 * @fileoverview md 产物里被脚本消费的固定格式机器行的解析。
 * 通则:凡是 md 内被脚本读的字节必须有固定格式契约,散文不进判据。
 * 解析纪律(防"正文示例误开门禁"):①先剥代码围栏——围栏里的判决行是引文不是判决;
 * ②恰好一条才算数——0 条 = 未收尾,多条 = 冲突,都返回 null(fail-closed,不默认放行)。
 * 消费方:sf-phase-gate / sf-autoplan-status(评审 Verdict)。
 */

/** 剥掉 ``` 围栏代码块:围栏里的机器行样例是引文,不进判据。 */
function stripFences(text: string): string {
  return text.replace(/```[\s\S]*?```/g, "");
}

/** 在剥围栏后的文本里找"恰好一条"机器行;0 条或多条 → null。 */
function uniqueLine(text: string, re: RegExp): string | null {
  const hits = [...stripFences(text).matchAll(re)];
  return hits.length === 1 ? hits[0]![1]! : null;
}

/** 计划阶段评审的判决行:顶格 `Verdict: PASS|PASS_WITH_CONCERNS|FAIL`。
 *  autoplan.md / plan-review.md / eng-review.md 同此格式,共用本解析器。 */
export type AutoplanVerdict = "PASS" | "PASS_WITH_CONCERNS" | "FAIL";

/**
 * 从计划阶段评审文件解析判决行。
 * @returns 判决值;无判决行/冲突多条 → null(调用方按"评审未收尾"处理,不默认放行)
 */
export function parseAutoplanVerdict(text: string): AutoplanVerdict | null {
  return uniqueLine(text, /^Verdict: (PASS_WITH_CONCERNS|PASS|FAIL)$/gm) as AutoplanVerdict | null;
}
