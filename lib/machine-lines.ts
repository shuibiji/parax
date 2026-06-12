// machine-lines.ts — md 产物里被脚本消费的固定格式机器行的解析。
// 通则:凡是 md 内被脚本读的字节必须有固定格式契约,散文不进判据。
// 解析纪律(防"正文示例误开门禁"):①先剥代码围栏——围栏里的判决行是引文不是判决;
// ②恰好一条才算数——0 条 = 未收尾,多条 = 冲突,都返回 null(fail-closed,不默认放行)。
// 消费方:sf-phase-gate(autoplan Verdict)、sf-tasks done 闸(review Verdict)、
// sf-merge-gate(Full-Verify 全量回归命令)。

/** 剥掉 ``` 围栏代码块:围栏里的机器行样例是引文,不进判据。 */
function stripFences(text: string): string {
  return text.replace(/```[\s\S]*?```/g, "");
}

/** 在剥围栏后的文本里找"恰好一条"机器行;0 条或多条 → null。 */
function uniqueLine(text: string, re: RegExp): string | null {
  const hits = [...stripFences(text).matchAll(re)];
  return hits.length === 1 ? hits[0]![1]! : null;
}

/** autoplan.md 的评审判决行:顶格 `Verdict: PASS|PASS_WITH_CONCERNS|FAIL`。 */
export type AutoplanVerdict = "PASS" | "PASS_WITH_CONCERNS" | "FAIL";

/**
 * 从 autoplan.md 全文解析判决行。
 * @returns 判决值;无判决行/冲突多条 → null(调用方按"评审未收尾"处理,不默认放行)
 */
export function parseAutoplanVerdict(text: string): AutoplanVerdict | null {
  return uniqueLine(text, /^Verdict: (PASS_WITH_CONCERNS|PASS|FAIL)$/gm) as AutoplanVerdict | null;
}

/** reviews/{Tnnn}.md 的评审判决行:顶格 `Verdict: APPROVE|BLOCKED`。
 *  done 闸只认 APPROVE;BLOCKED 重审覆盖重写本文件,最新判决唯一有效。 */
export type ReviewVerdict = "APPROVE" | "BLOCKED";

/**
 * 从任务评审文件全文解析判决行。
 * @returns 判决值;无判决行/冲突多条 → null(评审未收尾,done 闸不放行)
 */
export function parseReviewVerdict(text: string): ReviewVerdict | null {
  return uniqueLine(text, /^Verdict: (APPROVE|BLOCKED)$/gm) as ReviewVerdict | null;
}

/**
 * 从 autoplan.md 解析全量回归命令行(split 探测后回填):顶格 `Full-Verify: <cmd>`。
 * @returns 命令串;无该行/冲突多条 → null(合并门按缺前置处理,不默认放行)
 */
export function parseFullVerify(text: string): string | null {
  const v = uniqueLine(text, /^Full-Verify: (.+)$/gm);
  return v === null ? null : v.trim();
}
