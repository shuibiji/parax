/**
 * @fileoverview 扫一个需求夹里的评审产物,报状态(autoplan.md + 自动发现的 *-review.md)。
 * 用法: bun reviews.ts status <reqDir>
 *   → JSON {reviewed, primarySource, reviews:{<file>:{exists,verdict}}}。需求夹不存在 → exit 1
 * 自动发现:autoplan.md 是汇总(优先级最高);其余凡 `-review.md` 结尾的都算子审
 *   (plan-review/eng-review/将来的 ui-review… 无需改本文件)。
 * 消费方:scenarios(读哪份 findings + 是否评审过)、autoplan(取各审判决拼汇总)。
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { parseAutoplanVerdict } from "../lib/machine-lines.ts";

// ── 类型 ────────────────────────────────────────────────────────────────
interface ReviewInfo {
  exists: boolean;
  verdict: string | null;
}

interface ReviewState {
  reviewed: boolean;                       // 有任一评审产物
  primarySource: string | null;            // 该优先读哪份(找 findings 用)
  reviews: Record<string, ReviewInfo>;     // 汇总 + 各子审的状态
}

const SUMMARY_FILE = "autoplan.md";

// 子审优先级:plan-review 是必跑的根本审,排最前;eng-review 次之;未知类型(ui-review…)按名排后。
const SUB_PRIORITY = ["plan-review.md", "eng-review.md"];

// ── 扫描 ────────────────────────────────────────────────────────────────
/** 读一份评审文件的存在性 + 顶格 Verdict(三类评审同格式,共用 machine-lines 解析纪律)。 */
function readReview(path: string): ReviewInfo {
  const exists = existsSync(path);
  return { exists, verdict: exists ? parseAutoplanVerdict(readFileSync(path, "utf8")) : null };
}

/** 子审文件按优先级排序:已知的(plan-review→eng-review)在前,未知的按名排后。 */
function orderSubReviews(files: string[]): string[] {
  const known = SUB_PRIORITY.filter((k) => files.includes(k));
  const rest = files.filter((f) => !SUB_PRIORITY.includes(f)).sort();
  return [...known, ...rest];
}

/** 扫需求夹:autoplan.md + 自动发现的 *-review.md;按优先级挑 primarySource。夹不存在 → null。 */
function scanReviews(reqDir: string): ReviewState | null {
  if (!reqDir || !existsSync(reqDir)) {
    return null;
  }
  // 自动发现:凡 `-review.md` 结尾的都是子审(plan-review/eng-review/ui-review…)
  const subReviews = orderSubReviews(readdirSync(reqDir).filter((f) => /-review\.md$/.test(f)));

  const reviews: Record<string, ReviewInfo> = { [SUMMARY_FILE]: readReview(`${reqDir}/${SUMMARY_FILE}`) };
  for (const f of subReviews) {
    reviews[f] = readReview(`${reqDir}/${f}`);
  }

  // 优先级:汇总(autoplan.md) > 子审(已排序)。挑第一个真实存在的当 primarySource。
  const ordered = [SUMMARY_FILE, ...subReviews];
  const primarySource = ordered.find((f) => reviews[f]!.exists) ?? null;

  return { reviewed: primarySource !== null, primarySource, reviews };
}

// ── 分发 ────────────────────────────────────────────────────────────────
/** 跑一个子命令,写结果到 stdout/stderr,返回退出码。process.exit 在 main 统一收口。 */
function dispatch(cmd: string): number {
  switch (cmd) {
    case "status": {
      const reqDir = process.argv[3] ?? "";
      const state = scanReviews(reqDir);
      if (state === null) {
        process.stderr.write(`reviews status: not a directory: "${reqDir}"\n`);
        return 1;
      }
      process.stdout.write(JSON.stringify(state));
      return 0;
    }
    default: {
      process.stderr.write(`reviews: unknown subcommand "${cmd}" (status)\n`);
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
