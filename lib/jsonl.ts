// jsonl.ts — JSONL 文本逐行解析(坏行跳过 + warning,不抛错)。
// ───────────────────────────────────────────────────────────────────────
// JSONL:坏行跳过 + warn(纯解析;缺文件→[] 由 store.ts 包一层)
// ───────────────────────────────────────────────────────────────────────

/**
 * 解析 JSONL 文本:逐行 JSON.parse;坏行跳过并记一条带行号的 warning(不静默、不抛)。空白行忽略。
 * (文件缺失 → 空集 的规则在 store.ts,因为那需要 fs。)
 * @param content JSONL 文本(可空)
 * @returns records = 解析成功的对象;warnings = 坏行说明
 */
export function parseJsonlLines(content: string): { records: unknown[]; warnings: string[] } {
  const records: unknown[] = [];
  const warnings: string[] = [];
  if (content.length === 0) {return { records, warnings };}
  const lines = content.split("\n");
  lines.forEach((line, idx) => {
    if (line.trim().length === 0) {return;} // 空白行忽略
    try {
      records.push(JSON.parse(line));
    } catch (e) {
      warnings.push(`line ${idx + 1}: malformed JSON, skipped (${(e as Error).message})`);
    }
  });
  return { records, warnings };
}
