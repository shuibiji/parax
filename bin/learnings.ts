/**
 * @fileoverview learn skill 的经验库入口(读写合一,多命令分发)。
 * 用法: bun learnings.ts <cmd> ...
 *   log <slug> <json>      → 校验 + 反注入 + 盖 ts + 追加 jsonl。非法 → exit 1
 *   search <slug> <query> [--limit N] [--type X]  → 命中条目 JSON
 *   stats <slug>           → 条数 + 按 type 分布 + 平均置信度 JSON
 *   export <slug>          → markdown 汇总(人读)
 *   prune <slug>           → 清理低置信/失效条目,JSON {kept,removed}
 * 未知子命令 → exit 1。经验库逻辑内联;jsonl/文本走 lib/fs。
 */
import { join, isAbsolute } from "node:path";
import { existsSync } from "node:fs";
import { readJsonl, appendJsonl, writeText, expandTilde, hasInjection } from "../lib/file-io.ts";
import { projectDir } from "../lib/project-paths.ts";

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

export const LEARNING_SOURCES = [
  "observed",
  "user-stated",
  "inferred",
  "cross-model",
] as const;
export type LearningSource = (typeof LEARNING_SOURCES)[number];

export interface Learning {
  skill?: string;
  type: LearningType;
  key: string;
  insight: string;
  confidence: number;
  source?: LearningSource;
  files?: string[];
  ts: string;
}

/** 每项目 learnings.jsonl(经验存档,一项目一份)。 */
export function learningsPath(slug: string): string {
  return `${projectDir(slug)}/learnings.jsonl`;
}

/** 写入校验:type/key/confidence/insight/source 合规,且 insight 不含指令样注入片段。 */
function validateLearning(rec: Omit<Learning, "ts">): void {
  if (!LEARNING_TYPES.includes(rec.type)) {
    throw new RangeError(`learning: illegal type "${rec.type}"`);
  }
  if (!/^[a-z0-9_-]+$/.test(rec.key)) {
    throw new RangeError("learning: key must be kebab-case");
  }
  if (!Number.isInteger(rec.confidence) || rec.confidence < 1 || rec.confidence > 10) {
    throw new RangeError("learning: confidence must be int 1-10");
  }
  if (!rec.insight || rec.insight.trim().length === 0) {
    throw new RangeError("learning: insight required");
  }
  if (rec.source && !LEARNING_SOURCES.includes(rec.source)) {
    throw new RangeError("learning: illegal source");
  }
  // insight 会被注入未来 agent 上下文,含指令样片段 → 拒写
  if (hasInjection(rec.insight)) {
    throw new RangeError("learning: insight contains instruction-like content, rejected");
  }
}

/** 校验后盖当日 ISO 日期,追加进 jsonl(只增)。 */
function logLearning(file: string, rec: Omit<Learning, "ts">): void {
  validateLearning(rec);
  const ts = new Date().toISOString().slice(0, 10);
  appendJsonl(file, { ...rec, ts });
}

/** 一条记录字段是否齐全(挡住"合法 JSON 但缺字段"的坏行,防下游对 undefined 取值崩)。 */
function isWellFormedLearning(r: unknown): r is Learning {
  if (typeof r !== "object" || r === null) {
    return false;
  }
  const x = r as Record<string, unknown>;
  return typeof x["type"] === "string" && typeof x["key"] === "string"
    && typeof x["insight"] === "string" && typeof x["ts"] === "string"
    && typeof x["confidence"] === "number";
}

/** 读经验库:坏 JSON 行已由 readJsonl 跳过,这里再跳缺字段的坏记录;同 key+type 留 ts 最新一条。 */
function loadLearnings(file: string): Learning[] {
  const byKey = new Map<string, Learning>();
  for (const raw of readJsonl(file)) {
    if (!isWellFormedLearning(raw)) {
      console.warn(`[learnings] ${file}: skipped malformed record`);
      continue;
    }
    const k = `${raw.type}::${raw.key}`;
    const prev = byKey.get(k);
    if (!prev || raw.ts >= prev.ts) {
      byKey.set(k, raw);
    }
  }
  return [...byKey.values()];
}

/**
 * 置信度随时间衰减:observed/inferred 每 30 天 -1(下限 0);user-stated/cross-model 不衰减。
 * @param now 当前时间(可注入,便于测试)
 */
function effectiveConfidence(rec: Learning, now: Date = new Date()): number {
  const decays = rec.source === "observed" || rec.source === "inferred";
  if (!decays) {
    return rec.confidence;
  }
  const tsMs = new Date(rec.ts).getTime();
  if (Number.isNaN(tsMs)) {
    return rec.confidence; // 非法 ts → 不衰减(不污染排序)
  }
  const days = Math.max(0, Math.floor((now.getTime() - tsMs) / 86_400_000)); // 未来 ts → 不增益
  return Math.max(0, rec.confidence - Math.floor(days / 30));
}

/**
 * 检索:token-OR 匹配 key + insight + files[];按有效置信度→recency 排序;截断到 limit。
 * @param opts query 关键词(空格切 token)、type 过滤、limit 上限、now 当前时间(可注入)
 */
function searchLearnings(
  file: string,
  opts: { query?: string; type?: LearningType; limit?: number; now?: Date } = {},
): Learning[] {
  const now = opts.now ?? new Date();
  let list = loadLearnings(file);
  if (opts.type) {
    list = list.filter((r) => r.type === opts.type);
  }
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
    if (diff !== 0) {
      return diff;
    }
    return new Date(b.ts).getTime() - new Date(a.ts).getTime(); // 同置信度 → recency 降序
  });
  return typeof opts.limit === "number" ? list.slice(0, opts.limit) : list;
}

/** 条数 + 按 type 分布 + 平均置信度(去重后)。 */
function statsLearnings(file: string): { total: number; byType: Record<string, number>; avgConfidence: number } {
  const list = loadLearnings(file);
  const byType: Record<string, number> = {};
  let sum = 0;
  for (const r of list) {
    byType[r.type] = (byType[r.type] ?? 0) + 1;
    sum += r.confidence;
  }
  return { total: list.length, byType, avgConfidence: list.length ? sum / list.length : 0 };
}

/** 渲染 markdown 汇总(人读)。 */
function exportMarkdown(file: string): string {
  const list = loadLearnings(file).sort((a, b) => b.confidence - a.confidence);
  const lines = ["# Learnings", ""];
  for (const r of list) {
    lines.push(`- **[${r.type}] ${r.key}** (conf ${r.confidence}${r.source ? `, ${r.source}` : ""}): ${r.insight}`);
  }
  return lines.join("\n") + "\n";
}

/**
 * 清理:满足任一删除条件的经验(去重后)去掉后回写。
 * 条件1:有效置信度 < minConfidence;
 * 条件2(保守):files[] 非空 且 每个路径都能对 root 解析 且 全部不存在 → 删。
 * @param opts minConfidence 阈值(默认 1)、now 当前时间(可注入)、root 仓库根(解析相对路径)
 */
function pruneLearnings(
  file: string,
  opts: { minConfidence?: number; now?: Date; root?: string } = {},
): { kept: number; removed: number } {
  const min = opts.minConfidence ?? 1;
  const now = opts.now ?? new Date();
  const root = opts.root ?? process.cwd();
  const all = loadLearnings(file);
  const kept = all.filter((r) => {
    if (effectiveConfidence(r, now) < min) {
      return false;
    }
    // files[] 非空且全都对 root 解析后不存在 → 也删(任一路径不可解析 → 保守保留)
    if (r.files && r.files.length > 0) {
      const allAbsent = r.files.every((f) => {
        try {
          return !existsSync(isAbsolute(f) ? f : join(root, f));
        } catch {
          return false; // 解析失败 → 保守保留
        }
      });
      if (allAbsent) {
        return false;
      }
    }
    return true;
  });
  writeText(expandTilde(file), kept.map((r) => JSON.stringify(r)).join("\n") + (kept.length ? "\n" : ""));
  return { kept: kept.length, removed: all.length - kept.length };
}

/** 跑一个子命令,写结果到 stdout/stderr,返回退出码。process.exit 在 main 统一收口。 */
function dispatch(cmd: string): number {
  const slug = process.argv[3] ?? "";
  const file = learningsPath(slug);
  switch (cmd) {
    case "log": {
      let rec: Omit<Learning, "ts">;
      try {
        rec = JSON.parse(process.argv[4] ?? "{}") as Omit<Learning, "ts">;
      } catch {
        process.stderr.write("learnings log: invalid JSON\n");
        return 1;
      }
      try {
        logLearning(file, rec);
      } catch (e) {
        process.stderr.write(`learnings log: ${(e as Error).message}\n`);
        return 1;
      }
      return 0;
    }
    case "search": {
      const query = process.argv[4] ?? "";
      let limit = 10;
      let type: LearningType | undefined;
      for (let i = 4; i < process.argv.length; i++) {
        if (process.argv[i] === "--limit" && i + 1 < process.argv.length) {
          limit = parseInt(process.argv[i + 1]!, 10) || 10;
          i++;
        } else if (process.argv[i] === "--type" && i + 1 < process.argv.length) {
          type = process.argv[i + 1] as LearningType;
          i++;
        }
      }
      process.stdout.write(JSON.stringify(searchLearnings(file, { query, limit, type })));
      return 0;
    }
    case "stats": {
      process.stdout.write(JSON.stringify(statsLearnings(file)));
      return 0;
    }
    case "export": {
      process.stdout.write(exportMarkdown(file));
      return 0;
    }
    case "prune": {
      process.stdout.write(JSON.stringify(pruneLearnings(file)));
      return 0;
    }
    default: {
      process.stderr.write(`learnings: unknown subcommand "${cmd}" (log|search|stats|export|prune)\n`);
      return 1;
    }
  }
}

function main(): void {
  process.exit(dispatch(process.argv[2] ?? ""));
}

if (import.meta.main) {
  main();
}
