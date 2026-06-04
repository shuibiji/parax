// detection.ts — 产品类型 code 信号(I7,SC-18/autoplan PHASE0)。确定性关键词扫描,模糊才交 LLM。
// 对标 tailor product-type-detection:词边界匹配,code 默认 true,仅"纯写作"翻 false。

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
    if (re.test(lower)) n++;
  }
  return n;
}

/** code 默认 true;仅"写作关键词≥2 且 code 关键词=0"翻 false。返回信号便于 LLM 在模糊时裁。 */
export function detectCode(text: string): { code: boolean; codeHits: number; writingHits: number } {
  const codeHits = countMatches(text, CODE_KW);
  const writingHits = countMatches(text, WRITING_KW);
  const code = !(writingHits >= 2 && codeHits === 0);
  return { code, codeHits, writingHits };
}
