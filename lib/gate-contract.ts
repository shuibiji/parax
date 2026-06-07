// gate-contract.ts — 任务 phase 值集 + 去重 + 门禁失败提示映射。
// ───────────────────────────────────────────────────────────────────────
// tasks:phase 值集 + 按 id 去重(后者胜)
// ───────────────────────────────────────────────────────────────────────

export const TASK_PHASES = ["tech-review", "autoplan", "review-fix"] as const;

export interface TaskRecord {
  id: string;
  [k: string]: unknown;
}

/** 按 task `id` 去重,保留后出现(更新)的记录。 */
export function dedupTasks<T extends TaskRecord>(records: T[]): T[] {
  const byId = new Map<string, T>();
  for (const r of records) {byId.set(r.id, r);} // 后写覆盖
  return [...byId.values()];
}

// ───────────────────────────────────────────────────────────────────────
// 门禁 FAIL → 统一提示映射(不各 skill 手写)
// ───────────────────────────────────────────────────────────────────────

export type FailReason = "design-doc" | "missing-header" | "approach-assessment" | "scenarios" | "implementation-notes" | "code-review";

/** 缺失的前置产物 → 应先运行的 skill 提示。 */
export function failPrompt(reason: FailReason): string {
  switch (reason) {
    case "design-doc":
      return "无设计文档,请先 /plan";
    case "missing-header":
      return "设计文档缺 YAML 头(status/verdicts/artifacts),门禁无法判定。请用 /plan 重新生成,或对旧文档补头:sf-header-set status <doc> <status>";
    case "approach-assessment":
      return "设计文档未审,请先 /autoplan";
    case "scenarios":
      return "缺场景,请先 /autoplan(其 PHASE3 派发 case-review 产场景)";
    case "implementation-notes":
      return "缺 Implementation Notes,请先 /implement";
    case "code-review":
      return "缺 Code Review,请先 /review";
  }
}
