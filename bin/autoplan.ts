/**
 * @fileoverview autoplan skill 的入口:评审状态汇报 + 代码性判定(多命令分发)。
 * 用法: bun autoplan.ts <cmd> ...
 *   status <reqDir>     → 扫需求夹里有哪些评审文件 + 各自判决 + 优先读哪个,JSON。夹不存在 → exit 1
 *   code-detect <doc>   → 判这份需求是不是代码型工作,JSON {code,codeHits,writingHits}。读不了 → exit 2
 * autoplan 统筹 plan-review + eng-review 并产出 autoplan.md,故"读这仨评审状态"与"判代码性路由"都归此处。
 */
import { existsSync, readFileSync } from "node:fs";
import { parseAutoplanVerdict } from "../lib/machine-lines.ts";
import { readFileOrExit } from "../lib/store.ts";

// ── 类型 ────────────────────────────────────────────────────────────────
interface ReviewInfo {
  exists: boolean;
  verdict: string | null;
}

interface ReviewStatus {
  autoplan: ReviewInfo;
  planReview: ReviewInfo;
  engReview: ReviewInfo;
  reviewed: boolean;
  primarySource: string | null;
}

// ── status:扫评审文件 ─────────────────────────────────────────────────────
// 优先级即数组顺序:autoplan.md(汇总) > plan-review.md > eng-review.md(单审)。
const REVIEW_FILES = [
  { key: "autoplan", file: "autoplan.md" },
  { key: "planReview", file: "plan-review.md" },
  { key: "engReview", file: "eng-review.md" },
] as const;

/** 扫需求夹:每个评审文件在不在 + 顶格 Verdict;再按优先级挑 primarySource。夹不存在 → null。 */
function scanReviews(reqDir: string): ReviewStatus | null {
  if (!reqDir || !existsSync(reqDir)) {
    return null;
  }
  const result: Record<string, ReviewInfo> = {};
  for (const { key, file } of REVIEW_FILES) {
    const path = `${reqDir}/${file}`;
    const exists = existsSync(path);
    // 三类评审文件用同一套顶格 `Verdict:` 机器行,共用 machine-lines 的解析纪律(剥围栏 + 恰好一条)
    result[key] = { exists, verdict: exists ? parseAutoplanVerdict(readFileSync(path, "utf8")) : null };
  }
  let primarySource: string | null = null;
  for (const { key, file } of REVIEW_FILES) {
    if (result[key]!.exists) {
      primarySource = file;
      break;
    }
  }
  return {
    autoplan: result.autoplan!,
    planReview: result.planReview!,
    engReview: result.engReview!,
    reviewed: primarySource !== null,
    primarySource,
  };
}

// ── code-detect:代码性判定(autoplan 路由用)──────────────────────────────────
const CODE_KW = [
  "ts", "tsx", "js", "jsx", "html", "css", "vue", "react", "java", "python", "go", "golang",
  "ruby", "rust", "spring", "fastapi", "django", "express", "nestjs", "bash", "sh", "shell",
  "script", "dockerfile", "function", "class", "method", "module", "import", "export",
];
const WRITING_KW = [
  "readme", "blog post", "article", "marketing copy", "documentation", "tutorial",
  "guide", "changelog", "release notes", "abstract", "methodology", "citation",
];

/**
 * 判断一份需求文本是不是代码型工作。code 默认 true,仅当"写作关键词 ≥2 且 code 关键词 =0"才翻 false。
 * @returns code 结论 + 两类关键词命中数(命中数供 LLM 在模糊时自行裁断)
 */
export function detectCode(text: string): { code: boolean; codeHits: number; writingHits: number } {
  const codeHits = countMatches(text, CODE_KW);
  const writingHits = countMatches(text, WRITING_KW);
  return { code: !(writingHits >= 2 && codeHits === 0), codeHits, writingHits };
}

/** 词边界、大小写不敏感地数命中的关键词种数。 */
function countMatches(text: string, kws: string[]): number {
  const lower = text.toLowerCase();
  let n = 0;
  for (const kw of kws) {
    const re = new RegExp(`(?<![a-z0-9])${kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9])`, "i");
    if (re.test(lower)) {
      n++;
    }
  }
  return n;
}

// ── 分发 ────────────────────────────────────────────────────────────────
/** 跑一个子命令,写结果到 stdout/stderr,返回退出码。process.exit 在 main 统一收口。 */
function dispatch(cmd: string): number {
  switch (cmd) {
    case "status": {
      const reqDir = process.argv[3] ?? "";
      const status = scanReviews(reqDir);
      if (status === null) {
        process.stderr.write(`autoplan status: not a directory: "${reqDir}"\n`);
        return 1;
      }
      process.stdout.write(JSON.stringify(status));
      return 0;
    }
    case "code-detect": {
      // readFileOrExit 读不了直接 exit 2(不返回),与旧 sf-code-detect 行为一致
      const doc = readFileOrExit(process.argv[3] ?? "", "autoplan code-detect");
      process.stdout.write(JSON.stringify(detectCode(doc)));
      return 0;
    }
    default: {
      process.stderr.write(`autoplan: unknown subcommand "${cmd}" (status|code-detect)\n`);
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
