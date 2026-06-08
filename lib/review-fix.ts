// review-fix.ts — review→implement 整改任务的字段契约 + 校验。
// Fix-First 闭环里唯一靠模型手写的交接;给它一个机器校验器,写残了直接判无效。

/** review-fix 任务的固定 phase 值。 */
export const REVIEW_FIX_PHASE = "review-fix";

/** review 评审产出、交给 implement 执行的 review-fix 任务。 */
export interface ReviewFixTask {
  phase: typeof REVIEW_FIX_PHASE;
  /** 来源发现:哪条 review finding 触发了这个任务(可回溯)。 */
  source_finding: string;
  /** 是否改变行为:A 类机械整改为 false;改行为的需重新走 TDD。 */
  behavior_change: boolean;
  /** 涉及文件,至少一个。 */
  files: string[];
  /** 验证手段(命令/步骤),至少一条。 */
  verify: string[];
}

/** 非空字符串数组判定。 */
function isNonEmptyStringArray(v: unknown): boolean {
  return Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "string" && x.trim() !== "");
}

/** 校验一个对象是否满足 ReviewFixTask 契约。返回 valid 与逐条错误(空 = 合法)。不抛。 */
export function validateReviewFixTask(obj: unknown): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (typeof obj !== "object" || obj === null) {
    return { valid: false, errors: ["task must be an object"] };
  }
  const t = obj as Record<string, unknown>;
  if (t["phase"] !== REVIEW_FIX_PHASE) {
    errors.push(`phase must be "${REVIEW_FIX_PHASE}"`);
  }
  if (typeof t["source_finding"] !== "string" || (t["source_finding"] as string).trim() === "") {
    errors.push("source_finding must be a non-empty string");
  }
  if (typeof t["behavior_change"] !== "boolean") {
    errors.push("behavior_change must be a boolean");
  }
  if (!isNonEmptyStringArray(t["files"])) {
    errors.push("files must be a non-empty array of non-empty strings");
  }
  if (!isNonEmptyStringArray(t["verify"])) {
    errors.push("verify must be a non-empty array of non-empty strings");
  }
  return { valid: errors.length === 0, errors };
}
