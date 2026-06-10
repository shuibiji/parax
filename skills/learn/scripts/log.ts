// learn 模块:写侧(log)。校验 + 反注入 + 盖 ts + 追加 jsonl。
// 用法:bun skills/learn/scripts/log.ts <slug> <json>
import { learningsPath } from "../../../lib/paths.ts";
import { appendJsonl, hasInjection } from "../../../lib/store.ts";
import { type Learning, LEARNING_TYPES, LEARNING_SOURCES } from "../../../lib/learnings.ts";
export { type Learning, LEARNING_TYPES, LEARNING_SOURCES };

function validate(rec: Omit<Learning, "ts">): void {
  if (!LEARNING_TYPES.includes(rec.type)) {throw new RangeError(`learning: illegal type "${rec.type}"`);}
  if (!/^[a-z0-9_-]+$/.test(rec.key)) {throw new RangeError("learning: key must be kebab-case");}
  if (!Number.isInteger(rec.confidence) || rec.confidence < 1 || rec.confidence > 10) {throw new RangeError("learning: confidence must be int 1-10");}
  if (!rec.insight || rec.insight.trim().length === 0) {throw new RangeError("learning: insight required");}
  if (rec.source && !LEARNING_SOURCES.includes(rec.source)) {throw new RangeError("learning: illegal source");}
  // insight 含指令样注入片段 → 拒写(库内容会被注入未来 agent 上下文)
  if (hasInjection(rec.insight)) {throw new RangeError("learning: insight contains instruction-like content, rejected");}
}

export function logLearning(file: string, rec: Omit<Learning, "ts">): void {
  validate(rec);
  const ts = new Date().toISOString().slice(0, 10);
  appendJsonl(file, { ...rec, ts });
}

function main(): void {
  const slug = process.argv[2] ?? "";
  let rec: Omit<Learning, "ts">;
  try {
    rec = JSON.parse(process.argv[3] ?? "{}") as Omit<Learning, "ts">;
  } catch {
    process.stderr.write("learn-log: invalid JSON\n");
    process.exit(1);
  }
  try {
    logLearning(learningsPath(slug), rec);
  } catch (e) {
    // validate 非法(type/key/confidence/insight/source/注入)→ 干净退出,不抛裸栈
    process.stderr.write(`learn-log: ${(e as Error).message}\n`);
    process.exit(1);
  }
}

if (import.meta.main) {main();}
