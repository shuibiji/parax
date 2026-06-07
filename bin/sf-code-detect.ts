// sf-code-detect.ts — 产品类型的 code 信号:判断这份需求是不是代码型工作。
// 用法:bun sf-code-detect.ts <docPath>   消费方契约:stdout = {code,codeHits,writingHits} JSON(exit 0)。
// 逻辑内联:只有本命令用 detectCode,不抽到共享库。
import { readFileOrExit } from "../lib/file-helpers.ts";

const CODE_KW = [
  "ts", "tsx", "js", "jsx", "html", "css", "vue", "react", "java", "python", "go", "golang",
  "ruby", "rust", "spring", "fastapi", "django", "express", "nestjs", "bash", "sh", "shell",
  "script", "dockerfile", "function", "class", "method", "module", "import", "export",
];
const WRITING_KW = [
  "readme", "blog post", "article", "marketing copy", "documentation", "tutorial",
  "guide", "changelog", "release notes", "abstract", "methodology", "citation",
];

/** 词边界、大小写不敏感地数命中的关键词种数。 */
function countMatches(text: string, kws: string[]): number {
  const lower = text.toLowerCase();
  let n = 0;
  for (const kw of kws) {
    const re = new RegExp(`(?<![a-z0-9])${kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9])`, "i");
    if (re.test(lower)) {n++;}
  }
  return n;
}

/**
 * 判断一份需求文本是不是代码型工作。code 默认 true,仅当"写作关键词 ≥2 且 code 关键词 =0"才翻 false。
 * @param text 设计文档/需求文本
 * @returns code 结论 + 两类关键词命中数(命中数供 LLM 在模糊时自行裁断)
 */
export function detectCode(text: string): { code: boolean; codeHits: number; writingHits: number } {
  const codeHits = countMatches(text, CODE_KW);
  const writingHits = countMatches(text, WRITING_KW);
  const code = !(writingHits >= 2 && codeHits === 0);
  return { code, codeHits, writingHits };
}

function main(): void {
  const doc = readFileOrExit(process.argv[2] ?? "", "sf-code-detect");
  process.stdout.write(JSON.stringify(detectCode(doc)));
}

if (import.meta.main) {main();}
