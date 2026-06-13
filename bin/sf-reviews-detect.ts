// sf-reviews-detect.ts — 扫需求夹里有哪些评审文件,吐 JSON。
// 用法:bun sf-reviews-detect.ts <reqDir>
// 消费方:scenarios Step 2(读哪个评审文件)。
// 优先:autoplan.md > plan-review.md > tech-review.md(汇总 > 单审)。
// 退出码:0 = 正常(有/无评审都正常);1 = 需求夹不存在/读不了。
import { existsSync, readFileSync } from "node:fs";

const REVIEW_FILES = [
  { key: "autoplan", file: "autoplan.md" },
  { key: "planReview", file: "plan-review.md" },
  { key: "techReview", file: "tech-review.md" },
] as const;

interface ReviewInfo { exists: boolean; verdict: string | null; }
interface DetectResult {
  autoplan: ReviewInfo;
  planReview: ReviewInfo;
  techReview: ReviewInfo;
  reviewed: boolean;
  primarySource: string | null;
}

/** 读某文件的顶格 Verdict 机器行(复用 machine-lines 逻辑的简化版,不依赖 lib)。 */
function parseVerdict(text: string): string | null {
  // 剥围栏(围栏里的样例不是判决)
  const clean = text.replace(/```[\s\S]*?```/g, "");
  const hits = [...clean.matchAll(/^Verdict: (PASS_WITH_CONCERNS|PASS|FAIL)$/gm)];
  // 恰好一条才算;0 条/多条 → null
  return hits.length === 1 ? hits[0]![1]! : null;
}

function main(): void {
  const reqDir = process.argv[2] ?? "";
  if (!reqDir || !existsSync(reqDir)) {
    process.stderr.write(`sf-reviews-detect: not a directory: "${reqDir}"\n`);
    process.exit(1);
  }

  const result: Record<string, ReviewInfo> = {};
  for (const { key, file } of REVIEW_FILES) {
    const path = `${reqDir}/${file}`;
    const exists = existsSync(path);
    const verdict = exists ? parseVerdict(readFileSync(path, "utf8")) : null;
    result[key] = { exists, verdict };
  }

  // 优先:autoplan > planReview > techReview
  let primarySource: string | null = null;
  for (const { key, file } of REVIEW_FILES) {
    if (result[key]!.exists) { primarySource = file; break; }
  }

  const out: DetectResult = {
    autoplan: result.autoplan!,
    planReview: result.planReview!,
    techReview: result.techReview!,
    reviewed: primarySource !== null,
    primarySource,
  };

  process.stdout.write(JSON.stringify(out));
}

if (import.meta.main) { main(); }
