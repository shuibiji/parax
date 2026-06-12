// sf-design-doc-validate.ts — 校验 plan 落盘的设计文档结构(门禁式)。
// 用法:bun sf-design-doc-validate.ts <designDocPath>
// 消费方契约:stdout = {ok, errors[]} JSON;结构非法 → exit 1,合法 → exit 0;路径读不了 → exit 2。
// 文档是冻结快照:.draft- 草稿先过本关再 mv 成 design.md,此后只读 —— 这是它一生唯一的结构关卡。
// 正常文档无 frontmatter(type 住夹名/task_type 住台账行,文档头不设第三份表示);
// 唯一例外:supersede 时带一行 `supersedes: <旧需求号>` 的头。段名集走 lib/sections.ts。
import { readFileOrExit } from "../lib/store.ts";
import { SECTION_SET, hasSection } from "../lib/sections.ts";
import { isRequirementId } from "../lib/paths.ts";

// plan 落盘时必须在场的段(Existing Architecture 仅 change/refactor 用,合法但不强制)。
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
 * 校验可选的 supersedes 头。
 * 形状必须严格是三行:`---` / `supersedes: <需求号>` / `---` —— 任何别的键都非法
 * (防旧模板的 type/track/status 头复活)。
 * @returns 错误列表 + 剥掉头之后的正文(供段名检查,避免 `---` 干扰)
 */
export function checkOptionalHeader(doc: string): { errors: string[]; body: string } {
  if (!doc.startsWith("---\n")) { return { errors: [], body: doc }; }
  const m = doc.match(/^---\n([^\n]*)\n---\n?/);
  if (!m) {
    return { errors: ["unclosed frontmatter (only a single `supersedes: <requirement-id>` line is allowed)"], body: doc };
  }
  const kv = m[1]!.match(/^supersedes:\s*(\S+)\s*$/);
  if (!kv) {
    return { errors: [`illegal header line "${m[1]}" (only \`supersedes: <requirement-id>\` is allowed)`], body: doc.slice(m[0].length) };
  }
  if (!isRequirementId(kv[1]!)) {
    return { errors: [`supersedes value "${kv[1]}" is not a requirement id (USER-TYPE-YYYYMMDD-HHMMSS)`], body: doc.slice(m[0].length) };
  }
  return { errors: [], body: doc.slice(m[0].length) };
}

/**
 * 纯逻辑:校验设计文档结构。
 * ① 可选 supersedes 头:给了就必须严格合法(别的头一律拒)。
 * ② 文档里每个 `## ` 段标题都得在 SECTION_SET 内 —— 防写错段名,也防旧模板的回填段混入。
 * ③ plan 必备 7 段必须在场。
 * 不查 type/track/SC/CN:那些事实各有权威家(夹名/台账行),文档不再背第二份。
 * @param doc 设计文档全文
 * @returns 错误列表(空 = 全合法)
 */
export function validateDesignDoc(doc: string): string[] {
  const { errors, body } = checkOptionalHeader(doc);

  for (const line of body.split("\n")) {
    const m = line.match(/^(##\s+.+?)\s*$/);
    if (m && !SECTION_SET.has(m[1]!)) {
      errors.push(`illegal section name: "${m[1]}"`);
    }
  }
  for (const sec of PLAN_REQUIRED_SECTIONS) {
    if (!hasSection(body, sec)) {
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

if (import.meta.main) { main(); }
