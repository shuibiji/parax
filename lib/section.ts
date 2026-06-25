/**
 * @fileoverview Markdown 段提取:按 `## ` 标题取正文(到下一个同级标题或文末)。
 * 两个版本:简单版(不感知围栏)和围栏感知版(围栏里的 `## ` 不当边界,指纹用)。
 */

/** 取某 `## ` 段的正文(到下一个 `## ` 或文末);段不存在 → null。
 *  不感知围栏:围栏里的 `## ` 也会被当边界,所以不适用于内容含代码块的文档。
 *  适合结构校验等简单场景(输入通常已剥过围栏)。 */
export function extractSectionBody(text: string, header: string): string | null {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.trim() === header);
  if (start < 0) {
    return null;
  }
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^##\s/.test(l));
  return (end < 0 ? rest : rest.slice(0, end)).join("\n");
}

/** 围栏感知地取某 `## ` 段的正文:围栏里的 `## ` 不算段边界,正文原样保留(含围栏内容)。
 *  指纹用——围栏里的代码/schema 也是实质,改了要能察觉。 */
export function fenceAwareSectionBody(doc: string, header: string): string | null {
  const lines = doc.split("\n");
  let inFence = false;
  let start = -1;
  const out: string[] = [];
  for (const line of lines) {
    const isFence = /^```/.test(line.trim());
    if (start < 0) {
      if (!inFence && line.trim() === header) {
        start = 0; // 标记已进入目标段;后续行收集为正文
      } else {
        if (isFence) { inFence = !inFence; }
        continue;
      }
      if (isFence) { inFence = !inFence; }
      continue;
    }
    if (!inFence && /^##\s/.test(line)) {
      break; // 段结束:非围栏区的下一个 `## `
    }
    out.push(line);
    if (isFence) { inFence = !inFence; }
  }
  return start < 0 ? null : out.join("\n");
}
