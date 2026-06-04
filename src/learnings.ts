// learnings.ts — 跨会话经验库(I3,SC-10)。四道闸控制增长:
// (1) 去重 key+type 留最新 (2) 置信度衰减 observed/inferred 1pt/30d
// (3) prune 删陈旧/低置信 (4) 按相关性+limit 加载(磁盘大小不撑上下文)。
// 注:衰减需要时间戳 → logLearning 自动盖 `ts`(SC-10 schema 的实现侧补充字段)。
import { readJsonl, appendJsonl, writeText, expandTilde } from "./store.ts";

export const LEARNING_TYPES = [
  "pattern",
  "pitfall",
  "preference",
  "architecture",
  "tool",
  "operational",
  "investigation",
] as const;
export type LearningType = (typeof LEARNING_TYPES)[number];

export const LEARNING_SOURCES = ["observed", "user-stated", "inferred", "cross-model"] as const;
export type LearningSource = (typeof LEARNING_SOURCES)[number];

export interface Learning {
  skill?: string;
  type: LearningType;
  key: string;
  insight: string;
  confidence: number; // 1-10
  source?: LearningSource;
  files?: string[];
  ts: string; // ISO date,盖于 log 时,供衰减
}

/** 校验一条 learning(非法 → 抛,挡住污染库)。 */
function validate(rec: Omit<Learning, "ts">): void {
  if (!LEARNING_TYPES.includes(rec.type)) throw new RangeError(`learning: illegal type "${rec.type}"`);
  if (!/^[a-z0-9_-]+$/.test(rec.key)) throw new RangeError(`learning: key must be kebab-case: "${rec.key}"`);
  if (!Number.isInteger(rec.confidence) || rec.confidence < 1 || rec.confidence > 10)
    throw new RangeError(`learning: confidence must be int 1-10, got ${rec.confidence}`);
  if (!rec.insight || rec.insight.trim().length === 0) throw new RangeError("learning: insight required");
  if (rec.source && !LEARNING_SOURCES.includes(rec.source)) throw new RangeError(`learning: illegal source "${rec.source}"`);
}

/** 记一条经验(闸1 写入端):校验 + 盖 ts + 追加。 */
export function logLearning(file: string, rec: Omit<Learning, "ts">): void {
  validate(rec);
  const ts = new Date().toISOString().slice(0, 10);
  appendJsonl(file, { ...rec, ts });
}

/** 闸1 去重:同 key+type 只留最新(按 ts;ts 同则后写胜)。 */
export function loadLearnings(file: string): Learning[] {
  const recs = readJsonl(file) as Learning[];
  const byKey = new Map<string, Learning>();
  for (const r of recs) {
    const k = `${r.type}::${r.key}`;
    const prev = byKey.get(k);
    if (!prev || r.ts >= prev.ts) byKey.set(k, r);
  }
  return [...byKey.values()];
}

/** 闸2 置信度衰减:observed/inferred 每 30 天 -1(下限 0);其余(user-stated/cross-model)不衰减。 */
export function effectiveConfidence(rec: Learning, now: Date = new Date()): number {
  const decays = rec.source === "observed" || rec.source === "inferred";
  if (!decays) return rec.confidence;
  const tsMs = new Date(rec.ts).getTime();
  if (Number.isNaN(tsMs)) return rec.confidence; // 非法 ts → 不衰减(不污染排序)
  const days = Math.max(0, Math.floor((now.getTime() - tsMs) / 86_400_000)); // 未来 ts → 不增益
  return Math.max(0, rec.confidence - Math.floor(days / 30));
}

/** 闸4 按相关性 + limit 加载:type/query 过滤 → 有效置信度排序 → 截断。 */
export function searchLearnings(
  file: string,
  opts: { query?: string; type?: LearningType; limit?: number; now?: Date } = {},
): Learning[] {
  const now = opts.now ?? new Date();
  let list = loadLearnings(file);
  if (opts.type) list = list.filter((r) => r.type === opts.type);
  if (opts.query) {
    const q = opts.query.toLowerCase();
    list = list.filter((r) => r.key.toLowerCase().includes(q) || r.insight.toLowerCase().includes(q));
  }
  list.sort((a, b) => effectiveConfidence(b, now) - effectiveConfidence(a, now));
  return typeof opts.limit === "number" ? list.slice(0, opts.limit) : list;
}

/** stats:条目数 + 按 type 分布 + 平均置信度(去重后)。 */
export function statsLearnings(file: string): { total: number; byType: Record<string, number>; avgConfidence: number } {
  const list = loadLearnings(file);
  const byType: Record<string, number> = {};
  let sum = 0;
  for (const r of list) {
    byType[r.type] = (byType[r.type] ?? 0) + 1;
    sum += r.confidence;
  }
  return { total: list.length, byType, avgConfidence: list.length ? sum / list.length : 0 };
}

/** export:渲染 markdown 汇总(人读)。 */
export function exportMarkdown(file: string): string {
  const list = loadLearnings(file).sort((a, b) => b.confidence - a.confidence);
  const lines = ["# Learnings", ""];
  for (const r of list) {
    lines.push(`- **[${r.type}] ${r.key}** (conf ${r.confidence}${r.source ? `, ${r.source}` : ""}): ${r.insight}`);
  }
  return lines.join("\n") + "\n";
}

/** 闸3 prune:删有效置信度 < minConfidence 的(去重后),回写。返回 {kept, removed}。 */
export function pruneLearnings(
  file: string,
  opts: { minConfidence?: number; now?: Date } = {},
): { kept: number; removed: number } {
  const min = opts.minConfidence ?? 1;
  const now = opts.now ?? new Date();
  const all = loadLearnings(file);
  const kept = all.filter((r) => effectiveConfidence(r, now) >= min);
  writeText(expandTilde(file), kept.map((r) => JSON.stringify(r)).join("\n") + (kept.length ? "\n" : ""));
  return { kept: kept.length, removed: all.length - kept.length };
}
