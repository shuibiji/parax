/**
 * @fileoverview 扫需求夹里有哪些评审文件,吐 JSON。
 * 用法:bun sf-autoplan-status.ts <reqDir>
 * 消费方:scenarios Step 2(读哪个评审文件)、autoplan Step 3.1(取各审判决)。
 * 优先:autoplan.md > plan-review.md > eng-review.md(汇总 > 单审)。
 * 退出码:0 = 正常(有/无评审都正常);1 = 需求夹不存在/读不了。
 */
import { existsSync, readFileSync } from "node:fs";
import { parseAutoplanVerdict } from "../lib/machine-lines.ts";

const REVIEW_FILES = [
  { key: "autoplan", file: "autoplan.md" },
  { key: "planReview", file: "plan-review.md" },
  { key: "engReview", file: "eng-review.md" },
] as const;

interface ReviewInfo { exists: boolean; verdict: string | null; }
interface DetectResult {
  autoplan: ReviewInfo;
  planReview: ReviewInfo;
  engReview: ReviewInfo;
  reviewed: boolean;
  primarySource: string | null;
}

function main(): void {
  const reqDir = process.argv[2] ?? "";
  if (!reqDir || !existsSync(reqDir)) {
    process.stderr.write(`sf-autoplan-status: not a directory: "${reqDir}"\n`);
    process.exit(1);
  }

  const result: Record<string, ReviewInfo> = {};
  for (const { key, file } of REVIEW_FILES) {
    const path = `${reqDir}/${file}`;
    const exists = existsSync(path);
    // 三类评审文件用同一套顶格 `Verdict:` 机器行,共用 machine-lines 的解析纪律(剥围栏 + 恰好一条)
    const verdict = exists ? parseAutoplanVerdict(readFileSync(path, "utf8")) : null;
    result[key] = { exists, verdict };
  }

  // 优先:autoplan > planReview > engReview
  let primarySource: string | null = null;
  for (const { key, file } of REVIEW_FILES) {
    if (result[key]!.exists) { primarySource = file; break; }
  }

  const out: DetectResult = {
    autoplan: result.autoplan!,
    planReview: result.planReview!,
    engReview: result.engReview!,
    reviewed: primarySource !== null,
    primarySource,
  };

  process.stdout.write(JSON.stringify(out));
}

if (import.meta.main) { main(); }
