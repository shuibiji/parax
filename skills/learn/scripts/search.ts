// skills/learn/scripts/search.ts — 经验检索/统计/导出/清理(读侧)。
// 用法:bun skills/learn/scripts/search.ts <search <slug> <query> | stats <slug> | export <slug> | prune <slug>>
// 消费方契约:log → 校验+追加(非法 → 抛错 exit 非零);search/stats → JSON;export → markdown;prune → JSON。未知子命令 → exit 1。
// 经验库逻辑内联(单消费者);路径走 lib/paths.ts,jsonl/文本 走 lib/store.ts。
import { join, isAbsolute } from "node:path";
import { existsSync } from "node:fs";
import { learningsPath } from "../../../lib/paths.ts";
import { readJsonl, appendJsonl, writeText, expandTilde } from "../../../lib/store.ts";
import { type Learning, type LearningType, LEARNING_TYPES, type LearningSource, LEARNING_SOURCES } from "../../../lib/learnings.ts";
export { type Learning, type LearningType, LEARNING_TYPES, type LearningSource, LEARNING_SOURCES };

/** 一条记录是否字段齐全(挡住"合法 JSON 但缺字段"的坏行,防下游搜索对 undefined 取 .toLowerCase 崩)。 */
function isWellFormedLearning(r: unknown): r is Learning {
  if (typeof r !== "object" || r === null) {return false;}
  const x = r as Record<string, unknown>;
  return typeof x["type"] === "string" && typeof x["key"] === "string"
    && typeof x["insight"] === "string" && typeof x["ts"] === "string"
    && typeof x["confidence"] === "number";
}

/** 读经验库:坏 JSON 行已由 readJsonl 跳过,这里再跳过缺字段的坏记录;同 key+type 留 ts 最新一条。 */
export function loadLearnings(file: string): Learning[] {
  const byKey = new Map<string, Learning>();
  for (const raw of readJsonl(file)) {
    if (!isWellFormedLearning(raw)) {
      console.warn(`[learnings] ${file}: skipped malformed record`);
      continue;
    }
    const k = `${raw.type}::${raw.key}`;
    const prev = byKey.get(k);
    if (!prev || raw.ts >= prev.ts) {byKey.set(k, raw);}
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
 * 检索经验:token-OR 匹配 key + insight + files[];按有效置信度→recency 排序;截断到 limit。
 * @param file learnings.jsonl 路径
 * @param opts query 关键词(按空格切 token)、type 过滤、limit 上限、now 当前时间(可注入)
 * @returns 命中的经验,按有效置信度降序→recency 降序
 */
export function searchLearnings(
  file: string,
  opts: { query?: string; type?: LearningType; limit?: number; now?: Date } = {},
): Learning[] {
  const now = opts.now ?? new Date();
  let list = loadLearnings(file);
  if (opts.type) {list = list.filter((r) => r.type === opts.type);}
  if (opts.query) {
    const tokens = opts.query.toLowerCase().split(/\s+/).filter(Boolean);
    if (tokens.length > 0) {
      list = list.filter((r) => {
        const haystacks = [
          r.key.toLowerCase(),
          r.insight.toLowerCase(),
          ...(r.files ?? []).map((f) => f.toLowerCase()),
        ];
        return tokens.some((tok) => haystacks.some((h) => h.includes(tok)));
      });
    }
  }
  list.sort((a, b) => {
    const diff = effectiveConfidence(b, now) - effectiveConfidence(a, now);
    if (diff !== 0) {return diff;}
    // 同置信度 → 按 recency 降序(gstack 行为)
    return new Date(b.ts).getTime() - new Date(a.ts).getTime();
  });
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
 * 清理:满足任一删除条件的经验(去重后)去掉后回写文件。
 * 条件1:有效置信度 < minConfidence;
 * 条件2(保守):files[] 非空 且 每个路径都能对 root 解析 且 全部不存在 → 删;
 *   files[] 为空 / 至少一个文件还在 / 路径无法解析 → 只走数值闸。
 * @param file learnings.jsonl 路径
 * @param opts minConfidence 阈值(默认 1)、now 当前时间(可注入)、root 仓库根(用于解析相对路径)
 * @returns 保留与删除的条数
 */
export function pruneLearnings(
  file: string,
  opts: { minConfidence?: number; now?: Date; root?: string } = {},
): { kept: number; removed: number } {
  const min = opts.minConfidence ?? 1;
  const now = opts.now ?? new Date();
  const root = opts.root ?? process.cwd();
  const all = loadLearnings(file);
  const kept = all.filter((r) => {
    if (effectiveConfidence(r, now) < min) {return false;}
    // files[] 非空且全都对 root 解析后不存在 → 也删(保守:任一路径不可解析 → 保留)
    if (r.files && r.files.length > 0) {
      const allAbsent = r.files.every((f) => {
        try {
          const resolved = isAbsolute(f) ? f : join(root, f);
          return !existsSync(resolved);
        } catch {
          return false; // 解析失败 → 保守保留
        }
      });
      if (allAbsent) {return false;}
    }
    return true;
  });
  writeText(expandTilde(file), kept.map((r) => JSON.stringify(r)).join("\n") + (kept.length ? "\n" : ""));
  return { kept: kept.length, removed: all.length - kept.length };
}

function main(): void {
  const sub = process.argv[2] ?? "";
  const slug = process.argv[3] ?? "";
  const file = learningsPath(slug);
  switch (sub) {
    case "search": {
      const query = process.argv[4] ?? "";
      let limit = 10; // gstack 默认
      let type: LearningType | undefined;
      // 简陋 arg 解析:--limit N / --type X
      for (let i = 4; i < process.argv.length; i++) {
        if (process.argv[i] === "--limit" && i + 1 < process.argv.length) {
          limit = parseInt(process.argv[i + 1]!, 10) || 10; i++;
        } else if (process.argv[i] === "--type" && i + 1 < process.argv.length) {
          type = process.argv[i + 1] as LearningType; i++;
        }
      }
      const r = searchLearnings(file, { query, limit, type });
      process.stdout.write(JSON.stringify(r));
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
      process.stderr.write(`learn-search: unknown subcommand "${sub}" (search|stats|export|prune)\n`);
      process.exit(1);
  }
}

if (import.meta.main) {main();}
