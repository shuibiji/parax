// machine-lines.ts — md 产物里被脚本消费的固定格式机器行的解析。
// 通则:凡是 md 内被脚本读的字节必须有固定格式契约,散文不进判据。
// 当前唯一消费方:sf-phase-gate 读 autoplan.md 的 Verdict 行做 split/case-review 门禁。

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
