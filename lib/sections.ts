// sections.ts — 门禁判决常量 + 设计文档段名集 + 段识别/抽取。
// ───────────────────────────────────────────────────────────────────────
// 门禁结局:恰好 PASS/FAIL(枚举无第三值);GENERATE/不适用 不在此
// ───────────────────────────────────────────────────────────────────────

export const GATE_VERDICTS = ["PASS", "FAIL"] as const;
export type GateVerdict = (typeof GATE_VERDICTS)[number];

// ───────────────────────────────────────────────────────────────────────
// 段名集
// ───────────────────────────────────────────────────────────────────────

/** 设计文档全部合法段名。前 10 段为 plan 产出(plan v2),其余为下游阶段回填。 */
export const SECTION_SET: ReadonlySet<string> = new Set([
  // ── plan 写的 10 段(顺序见 gen-doc-sections)──
  "## Problem & Context",
  "## Existing Architecture",
  "## Premises",
  "## Goals & Non-goals",
  "## Success Criteria",
  "## Constraints",
  "## Approaches & Alternatives",
  "## Risks & Drawbacks",
  "## Dependencies",
  "## Open Questions",
  // ── 下游阶段回填 ──
  "## Approach Assessment",
  "## Technical Assessment",
  "## Test Plan",
  "## Reviewer Concerns",
  "## Decision Audit Trail",
  "## Scenarios",
  "## Implementation Notes",
  "## Code Review",
  "## Retrospective",
]);

/** 判定某个 `## ` 段标题是否作为整行出现在文本中。 */
export function hasSection(text: string, header: string): boolean {
  const escaped = header.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escaped}\\s*$`, "m").test(text);
}

/** `## ` 段标题 → 小写-连字符标识符(与 FailReason 同形,如 "## Approach Assessment"→"approach-assessment")。 */
export function sectionId(header: string): string {
  return header
    .replace(/^#+\s*/, "")            // 去 "## "
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")      // 非字母数字串 → 单连字符
    .replace(/^-+|-+$/g, "");          // 去首尾连字符
}

/** 文本中出现的全部合法段(SECTION_SET 顺序),以小写-连字符 id 返回。 */
export function presentSections(text: string): string[] {
  const out: string[] = [];
  for (const header of SECTION_SET_TRIMMED) {
    if (hasSection(text, header)) {out.push(sectionId(header));}
  }
  return out;
}

/** 从 SECTION_SET 移除 Premises(构建新 Set,ReadonlySet 不可变)。 */
export const SECTION_SET_TRIMMED: ReadonlySet<string> = new Set(
  [...SECTION_SET].filter((s) => s !== "## Premises")
);


/**
 * 抽取某个 `## ` 段的正文(从该段标题到下一个 `## ` 标题之间)。
 * @param text 整篇 markdown
 * @param header 段标题整行,如 "## Success Criteria"
 * @returns 段正文;段不存在 → 空串
 */
export function extractSection(text: string, header: string): string {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.trim() === header);
  if (start === -1) {return "";}
  const body: string[] = [];
  for (let i = start + 1; i < lines.length; i++) {
    if (/^##\s/.test(lines[i]!)) {break;}
    body.push(lines[i]!);
  }
  return body.join("\n");
}
