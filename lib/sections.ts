// sections.ts — 门禁判决常量 + 冻结 design doc 的段名集 + 段识别。
// ───────────────────────────────────────────────────────────────────────
// 门禁结局:恰好 PASS/FAIL(枚举无第三值);GENERATE/不适用 不在此
// ───────────────────────────────────────────────────────────────────────

export const GATE_VERDICTS = ["PASS", "FAIL"] as const;
export type GateVerdict = (typeof GATE_VERDICTS)[number];

// ───────────────────────────────────────────────────────────────────────
// 段名集
// ───────────────────────────────────────────────────────────────────────

/** 冻结 design doc 的全部合法段名,全部由 plan 一次产出(文档落盘即定格,无下游回填段)。
 *  目标融入 Problem & Direction 叙述;验收标准 = case-review 产出的场景,不在本文档。 */
export const SECTION_SET: ReadonlySet<string> = new Set([
  "## Problem & Direction",
  "## Existing Architecture",
  "## Premises",
  "## Constraints",
  "## Approaches & Alternatives",
  "## Risks & Drawbacks",
  "## Dependencies",
  "## Open Questions",
]);

/** 判定某个 `## ` 段标题是否作为整行出现在文本中。 */
export function hasSection(text: string, header: string): boolean {
  const escaped = header.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escaped}\\s*$`, "m").test(text);
}
