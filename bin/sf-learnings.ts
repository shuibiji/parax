// sf-learnings.ts — learnings 查询/维护(learn skill 读侧 + reflect 写侧)。
// 用法:bun sf-learnings.ts <log <slug> <json> | search <slug> <query> | stats <slug> | export <slug> | prune <slug>>
// 消费方契约:log → 校验+追加(非法 → 抛错 exit 非零);search/stats → JSON;export → markdown;prune → JSON。未知子命令 → exit 1。
// 经验库逻辑内联(单消费者);路径走 lib/paths.ts,jsonl/文本 走 lib/file-helpers.ts。
import { learningsPath } from "../lib/paths.ts";
import { readJsonl, appendJsonl, writeText, expandTilde } from "../lib/file-helpers.ts";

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
  if (!LEARNING_TYPES.includes(rec.type)) {throw new RangeError(`learning: illegal type "${rec.type}"`);}
  if (!/^[a-z0-9_-]+$/.test(rec.key)) {throw new RangeError(`learning: key must be kebab-case: "${rec.key}"`);}
  if (!Number.isInteger(rec.confidence) || rec.confidence < 1 || rec.confidence > 10)
    {throw new RangeError(`learning: confidence must be int 1-10, got ${rec.confidence}`);}
  if (!rec.insight || rec.insight.trim().length === 0) {throw new RangeError("learning: insight required");}
  if (rec.source && !LEARNING_SOURCES.includes(rec.source)) {throw new RangeError(`learning: illegal source "${rec.source}"`);}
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
    if (!prev || r.ts >= prev.ts) {byKey.set(k, r);}
  }
  return [...byKey.values()];
}

/**
 * 置信度随时间衰减:observed/inferred 每 30 天 -1(下限 0);user-stated/cross-model 不衰减。
 * @param rec 一条经验
 * @param now 当前时间(可注入,便于测试)
 * @returns 衰减后的有效置信度
 */
export function effectiveConfidence(rec: Learning, now: Date = new Date()): number {
  const decays = rec.source === "observed" || rec.source === "inferred";
  if (!decays) {return rec.confidence;}
  const tsMs = new Date(rec.ts).getTime();
  if (Number.isNaN(tsMs)) {return rec.confidence;} // 非法 ts → 不衰减(不污染排序)
  const days = Math.max(0, Math.floor((now.getTime() - tsMs) / 86_400_000)); // 未来 ts → 不增益
  return Math.max(0, rec.confidence - Math.floor(days / 30));
}

/**
 * 检索经验:type/query 过滤 → 按有效置信度排序 → 截断到 limit。
 * @param file learnings.jsonl 路径
 * @param opts query 关键词、type 过滤、limit 上限、now 当前时间(可注入)
 * @returns 命中的经验,按有效置信度降序
 */
export function searchLearnings(
  file: string,
  opts: { query?: string; type?: LearningType; limit?: number; now?: Date } = {},
): Learning[] {
  const now = opts.now ?? new Date();
  let list = loadLearnings(file);
  if (opts.type) {list = list.filter((r) => r.type === opts.type);}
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

/**
 * 清理:删掉有效置信度 < minConfidence 的经验(去重后),回写文件。
 * @param file learnings.jsonl 路径
 * @param opts minConfidence 阈值(默认 1)、now 当前时间(可注入)
 * @returns 保留与删除的条数
 */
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

function main(): void {
  const sub = process.argv[2] ?? "";
  const slug = process.argv[3] ?? "";
  const file = learningsPath(slug);
  switch (sub) {
    case "log": {
      // 写侧:logLearning 内部校验,非法 type/key/confidence → 抛错 → 非零退出。
      const rec = JSON.parse(process.argv[4] ?? "{}") as Omit<Learning, "ts">;
      logLearning(file, rec);
      return;
    }
    case "search": {
      const query = process.argv[4] ?? "";
      process.stdout.write(JSON.stringify(searchLearnings(file, { query })));
      return;
    }
    case "stats":
      process.stdout.write(JSON.stringify(statsLearnings(file)));
      return;
    case "export":
      process.stdout.write(exportMarkdown(file));
      return;
    case "prune":
      process.stdout.write(JSON.stringify(pruneLearnings(file)));
      return;
    default:
      process.stderr.write(`sf-learnings: unknown subcommand "${sub}" (search|stats|export|prune|log)\n`);
      process.exit(1);
  }
}

if (import.meta.main) {main();}
