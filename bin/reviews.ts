/**
 * @fileoverview 评审产物入口:报状态 + 取新文件名(多命令分发)。
 * 用法: bun reviews.ts <cmd> ...
 *   status <plan-dir>  → JSON {reviewed, primarySource, reviews:{<file>:{exists,verdict}}}。夹不存在 → exit 1
 *   name <type>       → 打印一份新评审文件名 <type>-<当前时间戳>.md(评审 skill 落盘前取名,避免 LLM 猜时间)
 * 评审文件规约:<type>-<YYYYMMDD-HHMMSS>.md,每次重评审一份独立文件、永不覆盖,取时间戳最新的为准。
 * 自动发现:autoplan(汇总,优先级最高)+ 任意 *-review(plan-review/eng-review/将来 ui-review…)。
 * 消费方:scenarios(读哪份 findings + 是否评审过)、autoplan(取各审判决拼汇总)。
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";

import { getTimestamp } from "../lib/timestamp.ts";
/** 一份评审文件:种类 + 时间戳 + 原文件名。 */
interface ReviewFile {
  type: string;
  dt: string;
  file: string;
}

/** 解析评审文件名 `<type>-<YYYYMMDD-HHMMSS>.md` → {type, dt, file};不符规约 → null。 */
function parseReviewFile(name: string): ReviewFile | null {
  const m = name.match(/^(.+)-(\d{8}-\d{6})\.md$/);
  if (!m) {
    return null;
  }
  return { type: m[1]!, dt: m[2]!, file: name };
}

/** 从一堆文件名里,每个 type 取时间戳最大的那份(= 最新评审)。非评审文件忽略。 */
export function getLatestReviews(names: string[]): ReviewFile[] {
  const byType = new Map<string, ReviewFile>();
  for (const name of names) {
    const r = parseReviewFile(name);
    if (!r) {
      continue;
    }
    const prev = byType.get(r.type);
    if (!prev || r.dt > prev.dt) {
      byType.set(r.type, r);
    }
  }
  return [...byType.values()];
}

/** 剥掉 ``` 围栏代码块:围栏里的内容是引文,不进判据。 */
function stripFences(text: string): string {
  return text.replace(/```[\s\S]*?```/g, "");
}

/**
 * 评审判决:顶格 `Verdict: <value>`。
 * 计划评审(plan-review/eng-review/autoplan):PASS | PASS_WITH_CONCERNS | FAIL。
 * 终审(review):APPROVE | BLOCKED(APPROVE 才落盘,BLOCKED 不写文件)。
 */
export type ReviewVerdict = "PASS" | "PASS_WITH_CONCERNS" | "FAIL" | "APPROVE" | "BLOCKED";

/**
 * 从评审文件正文解析判决行。
 * @returns 判决值;无判决行/冲突多条 → null(调用方按"评审未收尾"处理,不默认放行)
 */
export function parseReviewVerdict(text: string): ReviewVerdict | null {
  const hits = [...stripFences(text).matchAll(/^Verdict: (PASS_WITH_CONCERNS|PASS|FAIL|APPROVE|BLOCKED)$/gm)];
  return hits.length === 1 ? (hits[0]![1]! as ReviewVerdict) : null;
}


interface ReviewInfo {
  exists: boolean;
  verdict: string | null;
}

interface ReviewState {
  reviewed: boolean;                       // 有任一评审产物
  primarySource: string | null;            // 该优先读哪份(找 findings 用)
  reviews: Record<string, ReviewInfo>;     // 各 type 最新一份的状态
}

// autoplan 是汇总,优先级最高;子审里 plan-review(根本审)优先于 eng-review,未知类型(ui-review…)排后。
const TYPE_PRIORITY = ["autoplan", "plan-review", "eng-review"];

/** 读一份评审文件的存在性 + 顶格 Verdict。 */
function readReview(path: string): ReviewInfo {
  const exists = existsSync(path);
  return { exists, verdict: exists ? parseReviewVerdict(readFileSync(path, "utf8")) : null };
}

/** 评审类型优先级排序:已知的(autoplan→plan-review→eng-review)在前,未知的按名排后。 */
function byPriority(a: string, b: string): number {
  const ia = TYPE_PRIORITY.indexOf(a);
  const ib = TYPE_PRIORITY.indexOf(b);
  if (ia !== -1 && ib !== -1) {
    return ia - ib;
  }
  if (ia !== -1) {
    return -1;
  }
  if (ib !== -1) {
    return 1;
  }
  return a.localeCompare(b);
}

/** 扫计划夹:每个评审 type 取最新一份;按优先级挑 primarySource。夹不存在 → null。 */
function scanReviews(planDirPath: string): ReviewState | null {
  if (!planDirPath || !existsSync(planDirPath)) {
    return null;
  }
  // 每个 type 取时间戳最新的那份(plan-review-{dt}.md / autoplan-{dt}.md …)
  const latest = getLatestReviews(readdirSync(planDirPath)).sort((a, b) => byPriority(a.type, b.type));

  const reviews: Record<string, ReviewInfo> = {};
  for (const r of latest) {
    reviews[r.file] = readReview(`${planDirPath}/${r.file}`);
  }
  // 优先级最高且存在的那份就是 primarySource(latest 已按优先级排序,第一份即最优)
  const primarySource = latest[0]?.file ?? null;

  return { reviewed: primarySource !== null, primarySource, reviews };
}

/** 跑一个子命令,写结果到 stdout/stderr,返回退出码。process.exit 在 main 统一收口。 */
function dispatch(cmd: string): number {
  switch (cmd) {
    case "status": {
      const planDirPath = process.argv[3] ?? "";
      const state = scanReviews(planDirPath);
      if (state === null) {
        process.stderr.write(`reviews status: not a directory: "${planDirPath}"\n`);
        return 1;
      }
      process.stdout.write(JSON.stringify(state));
      return 0;
    }
    case "name": {
      const type = process.argv[3] ?? "";
      if (!/^[a-z][a-z0-9-]*$/.test(type)) {
        process.stderr.write(`reviews name: illegal type "${type}" (lowercase kebab, e.g. plan-review)\n`);
        return 1;
      }
      process.stdout.write(`${type}-${getTimestamp()}.md`);
      return 0;
    }
    default: {
      process.stderr.write(`reviews: unknown subcommand "${cmd}" (status|name)\n`);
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
