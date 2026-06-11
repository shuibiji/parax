// sf-design-doc-validate.ts — 校验 plan 落盘的设计文档结构(门禁式)。
// 用法:bun sf-design-doc-validate.ts <designDocPath>
// 消费方契约:stdout = {ok, errors[]} JSON;结构非法 → exit 1,合法 → exit 0;路径读不了 → exit 2。
// 文档是冻结快照:落盘这一刻校验一次,此后只读 —— 这里是它一生唯一的结构关卡。
// 段名集走 lib/sections.ts,冻结头解析走 lib/design-header.ts,读文件走 lib/store.ts。
import { readFileOrExit } from "../lib/store.ts";
import { SECTION_SET, hasSection } from "../lib/sections.ts";
import { parseDesignHeader } from "../lib/design-header.ts";

// plan 落盘时必须在场的段(Existing Architecture 仅 change/refactor 用,不强制)。
const PLAN_REQUIRED_SECTIONS: readonly string[] = [
  "## Problem & Direction",
  "## Premises",
  "## Constraints",
  "## Approaches & Alternatives",
  "## Risks & Drawbacks",
  "## Dependencies",
  "## Open Questions",
];

/**
 * 纯逻辑:校验设计文档结构。
 * ① 冻结头必须在场且合法(type 必填闭集;track/sourceMode 给了须合法)。
 * ② 文档里每个 `## ` 段标题都得在 SECTION_SET 内 —— 防写错段名,也防旧模板的回填段混入。
 * ③ plan 必备段必须在场。
 * @param doc 设计文档全文
 * @returns 错误列表(空 = 全合法)
 */
export function validateDesignDoc(doc: string): string[] {
  const errors: string[] = [];

  // ① 冻结头:缺头/坏头都拒(头是文档身份的一部分,落盘后不可补救)
  if (parseDesignHeader(doc) === null) {
    errors.push("missing or invalid YAML header (required: type; optional: track/supersedes/sourceMode)");
  }

  // ② 非法段名:逐个 `## ` 标题行比对 SECTION_SET
  for (const line of doc.split("\n")) {
    const m = line.match(/^(##\s+.+?)\s*$/);
    if (m && !SECTION_SET.has(m[1]!)) {
      errors.push(`illegal section name: "${m[1]}"`);
    }
  }

  // ③ 必备段缺失
  for (const sec of PLAN_REQUIRED_SECTIONS) {
    if (!hasSection(doc, sec)) {
      errors.push(`missing required section: "${sec}"`);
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
