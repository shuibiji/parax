/**
 * @fileoverview Markdown 文本解析工具:剥代码围栏、取段落正文。
 * 跨命令共用(plan/scenarios 的结构校验、review 的判决解析)。
 */

/** 剥掉 ``` 围栏代码块:围栏里的内容是引文,不进结构/判据。 */
export function stripFences(text: string): string {
  return text.replace(/```[\s\S]*?```/g, "");
}

/** 取某 `## ` 段的正文(到下一个 `## ` 或文末);段不存在 → null。 */
export function sectionBody(text: string, header: string): string | null {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.trim() === header);
  if (start < 0) {
    return null;
  }
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^##\s/.test(l));
  return (end < 0 ? rest : rest.slice(0, end)).join("\n");
}
