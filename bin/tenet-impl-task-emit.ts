/**
 * @fileoverview 发一条实现任务 JSONL(供 eng-review 逐条写入)。
 * 用法: bun tenet-impl-task-emit.ts <plan-dir> <phase> <json>
 */
import { emitTask } from "../lib/task-store.ts";

/** plan-dir: 必须为绝对路径(底层 assertAbsolutePlanDir 拦住相对/空)。 */
const planDirPath = process.argv[2] ?? "";
/** phase: 只能是 plan-review 或 eng-review(底层闭集校验)。 */
const phase = process.argv[3] ?? "";
const raw = process.argv[4] ?? "";

// JSON 解析——语法坏直接拒,不把非对象传给 emitTask
let record: unknown;
try {
  record = JSON.parse(raw);
} catch {
  process.stderr.write("impl-task-emit: invalid JSON\n");
  process.exit(1);
}

// 必须是 JSON 对象(数组/null/原始值拒)
if (record === null || typeof record !== "object") {
  process.stderr.write("impl-task-emit: record must be a JSON object\n");
  process.exit(1);
}

// emitTask 再做字段级校验(phase/files/component/title 等闭集 + plan-dir 防呆)
try {
  emitTask(planDirPath, phase, record as Record<string, unknown>);
} catch (e) {
  process.stderr.write(`impl-task-emit: ${(e as Error).message}\n`);
  process.exit(1);
}
