// machine-lines.ts — md 产物里被脚本消费的固定格式机器行的解析。
// 通则:凡是 md 内被脚本读的字节必须有固定格式契约,散文不进判据。
// 消费方:sf-phase-gate(autoplan Verdict)、sf-plan-tasks done 闸(review Verdict)、
// sf-merge-gate(Full-Verify 全量回归命令)。

/** autoplan.md 的评审判决行:顶格 `Verdict: PASS|PASS_WITH_CONCERNS|FAIL`。 */
export type AutoplanVerdict = "PASS" | "PASS_WITH_CONCERNS" | "FAIL";

/**
 * 从 autoplan.md 全文解析判决行。
 * @returns 判决值;无判决行 → null(调用方按"评审未收尾"处理,不默认放行)
 */
export function parseAutoplanVerdict(text: string): AutoplanVerdict | null {
  const m = text.match(/^Verdict: (PASS_WITH_CONCERNS|PASS|FAIL)$/m);
  return m ? (m[1] as AutoplanVerdict) : null;
}

/** reviews/{Tnnn}.md 的评审判决行:顶格 `Verdict: APPROVE|BLOCKED`。
 *  done 闸只认 APPROVE;BLOCKED 重审覆盖重写本文件,最新判决唯一有效。 */
export type ReviewVerdict = "APPROVE" | "BLOCKED";

/**
 * 从任务评审文件全文解析判决行。
 * @returns 判决值;无判决行 → null(评审未收尾,done 闸不放行)
 */
export function parseReviewVerdict(text: string): ReviewVerdict | null {
  const m = text.match(/^Verdict: (APPROVE|BLOCKED)$/m);
  return m ? (m[1] as ReviewVerdict) : null;
}

/**
 * 从 autoplan.md 解析全量回归命令行(split 探测后回填):顶格 `Full-Verify: <cmd>`。
 * @returns 命令串;无该行 → null(合并门按缺前置处理,不默认放行)
 */
export function parseFullVerify(text: string): string | null {
  const m = text.match(/^Full-Verify: (.+)$/m);
  return m ? m[1]!.trim() : null;
}
