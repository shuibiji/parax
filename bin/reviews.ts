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
import { getLatestReviews, parseReviewVerdict } from "../lib/review.ts";
import { getTimestamp } from "../lib/timestamp.ts";

// 类型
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

// 分发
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
