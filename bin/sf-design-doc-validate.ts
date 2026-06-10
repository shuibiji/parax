// sf-design-doc-validate.ts — 校验 plan 落盘的设计文档正文结构(门禁式)。
// 用法:bun sf-design-doc-validate.ts <designDocPath>
// 消费方契约:stdout = {ok, errors[]} JSON;结构非法 → exit 1,合法 → exit 0;路径读不了 → exit 2。
// 段名集走 lib/sections.ts,SC/CN 正则走 lib/traceability.ts,读文件走 lib/store.ts。
import { readFileOrExit } from "../lib/store.ts";
import { SECTION_SET, hasSection, extractSection } from "../lib/sections.ts";
import { parseRefs } from "../lib/traceability.ts";

// plan 落盘时必须在场的段(Existing Architecture 仅 change/refactor 用,不强制)。
const PLAN_REQUIRED_SECTIONS: readonly string[] = [
  "## Problem & Context",
  "## Premises",
  "## Goals & Non-goals",
  "## Success Criteria",
  "## Constraints",
  "## Approaches & Alternatives",
  "## Risks & Drawbacks",
  "## Dependencies",
  "## Open Questions",
];

/**
 * 纯逻辑:校验设计文档正文结构。
 * ① 文档里每个 `## ` 段标题都得在 SECTION_SET(合法段名集)内 —— 防写错段名。
 * ② plan 必备段必须在场。
 * ③ Success Criteria 段至少 1 条 SC-N;Constraints 段至少 1 条 CN-N(格式正确)。
 * @param doc 设计文档全文
 * @returns 错误列表(空 = 全合法)
 */
export function validateDesignDoc(doc: string): string[] {
  const errors: string[] = [];

  // ① 非法段名:逐个 `## ` 标题行比对 SECTION_SET
  for (const line of doc.split("\n")) {
    const m = line.match(/^(##\s+.+?)\s*$/);
    if (m && !SECTION_SET.has(m[1]!)) {
      errors.push(`illegal section name: "${m[1]}"`);
    }
  }

  // ② 必备段缺失
  for (const sec of PLAN_REQUIRED_SECTIONS) {
    if (!hasSection(doc, sec)) {
      errors.push(`missing required section: "${sec}"`);
    }
  }

  // ③ SC/CN 格式:对应段里至少有一条合法 id
  if (hasSection(doc, "## Success Criteria")) {
    const scRefs = parseRefs(extractSection(doc, "## Success Criteria")).filter((r) => r.startsWith("SC-"));
    if (scRefs.length === 0) {
      errors.push("Success Criteria section has no valid SC-N entry");
    }
  }
  if (hasSection(doc, "## Constraints")) {
    const cnRefs = parseRefs(extractSection(doc, "## Constraints")).filter((r) => r.startsWith("CN-"));
    if (cnRefs.length === 0) {
      errors.push("Constraints section has no valid CN-N entry");
    }
  }

  return errors;
}

function main(): void {
  const path = process.argv[2] ?? "";
  const doc = readFileOrExit(path, "sf-design-doc-validate"); // 读不了 → exit 2(不返回)
  const errors = validateDesignDoc(doc);
  process.stdout.write(JSON.stringify({ ok: errors.length === 0, errors }));
  process.exit(errors.length === 0 ? 0 : 1);
}

if (import.meta.main) {main();}
