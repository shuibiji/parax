// sf-design-validate.ts — 校验 plan 落盘的设计文档结构(门禁式)。
// 用法:bun sf-design-validate.ts <designDocPath> [slug]
//   给了 slug 且文档带 supersedes 头时,加验目标需求夹真实存在(防手滑指错号)。
// 消费方契约:stdout = {ok, errors[]} JSON;结构非法 → exit 1,合法 → exit 0;路径读不了 → exit 2。
// 文档是冻结快照:.draft- 草稿先过本关再 mv 成 design.md,此后只读 —— 这是它一生唯一的结构关卡。
// 正常文档无 frontmatter(type 住夹名/task_type 住台账行,文档头不设第三份表示);
// 唯一例外:supersede 时带一行 `supersedes: <旧需求号>` 的头。段名集走 lib/design-sections.ts。
// 内容地板:必备段不许空着(有没有字是结构问题;字说得对不对归 autoplan 评审)。
import { existsSync } from "node:fs";
import { readFileOrExit, expandTilde } from "../lib/store.ts";

import { isRequirementId, requirementDir } from "../lib/requirement.ts";

// ── 段名集(原 lib/design-sections;唯一消费方就是本文件,单消费方件随消费方住)──
/** 冻结 design doc 的全部合法段名,全部由 plan 一次产出(文档落盘即定格,无下游回填段)。
 *  只收纳技术设计相关段,不含市场/获客/教练向段;验收标准 = scenarios 产出的场景,
 *  不在本文档(故无 Success Criteria 段)。十二段全部必在场:无内容的段显式写"无"
 *  (Cross-Model 未跑第二意见 / Dependencies 无依赖 / Open Questions 无遗留),缺段与
 *  "漏填"在冻结文档里有歧义,故不许整段省略。 */
export const SECTION_SET: ReadonlySet<string> = new Set([
  "## Problem Statement",
  "## Status Quo",
  "## Existing Architecture",
  "## Premises",
  "## Cross-Model Perspective",
  "## Constraints",
  "## Narrowest Wedge",
  "## Approaches Considered",
  "## Recommended Approach",
  "## Risks & Drawbacks",
  "## Dependencies",
  "## Open Questions",
]);

/** 判定某个 `## ` 段标题是否作为整行出现在文本中。 */
export function hasSection(text: string, header: string): boolean {
  const escaped = header.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escaped}\\s*$`, "m").test(text);
}



// plan 落盘时必须在场的段:十二段全必在(无内容写"无",不许整段缺席)。
// Existing Architecture 三类都写(feature 写周边接入点,非深读全图)——消除旧的可选特例。
const PLAN_REQUIRED_SECTIONS: readonly string[] = [
  "## Problem Statement",
  "## Status Quo",
  "## Existing Architecture",
  "## Premises",
  "## Cross-Model Perspective",
  "## Constraints",
  "## Narrowest Wedge",
  "## Approaches Considered",
  "## Recommended Approach",
  "## Risks & Drawbacks",
  "## Dependencies",
  "## Open Questions",
];

/**
 * 校验可选的 supersedes 头。
 * 形状必须严格是三行:`---` / `supersedes: <需求号>` / `---` —— 任何别的键都非法
 * (防旧模板的 type/track/status 头复活)。
 * @returns 错误列表 + 剥掉头之后的正文(供段名检查,避免 `---` 干扰)+ 解析出的 supersedes 值
 */
export function checkOptionalHeader(doc: string): { errors: string[]; body: string; supersedes: string | null } {
  if (!doc.startsWith("---\n")) { return { errors: [], body: doc, supersedes: null }; }
  const m = doc.match(/^---\n([^\n]*)\n---\n?/);
  if (!m) {
    return { errors: ["unclosed frontmatter (only a single `supersedes: <requirement-id>` line is allowed)"], body: doc, supersedes: null };
  }
  const kv = m[1]!.match(/^supersedes:\s*(\S+)\s*$/);
  if (!kv) {
    return { errors: [`illegal header line "${m[1]}" (only \`supersedes: <requirement-id>\` is allowed)`], body: doc.slice(m[0].length), supersedes: null };
  }
  if (!isRequirementId(kv[1]!)) {
    return { errors: [`supersedes value "${kv[1]}" is not a requirement id (USER-TYPE-YYYYMMDD-HHMMSS)`], body: doc.slice(m[0].length), supersedes: null };
  }
  return { errors: [], body: doc.slice(m[0].length), supersedes: kv[1]! };
}

/** 剥掉 ``` 围栏代码块:围栏里引用的 `## 标题` 是示例不是段名,不进结构判据。
 *  代价(已接受):正文只有围栏的必备段会被判空——必备段本就该有散文回答,纯围栏即未回答。 */
function stripFences(text: string): string {
  return text.replace(/```[\s\S]*?```/g, "");
}

/** 取某 `## ` 段的正文(到下一个 `## ` 或文末)。段不存在 → null。 */
function sectionBody(text: string, header: string): string | null {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.trim() === header);
  if (start < 0) { return null; }
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => l.startsWith("## "));
  return (end < 0 ? rest : rest.slice(0, end)).join("\n");
}

/**
 * 纯逻辑:校验设计文档结构。
 * ① 可选 supersedes 头:给了就必须严格合法(别的头一律拒)。
 * ② 文档里每个 `## ` 段标题都得在 SECTION_SET 内 —— 防写错段名,也防旧模板的回填段混入。
 * ③ plan 必备 7 段必须在场,且正文非空(空段 = 没回答,结构不合格)。
 * 不查 type/track/SC/CN:那些事实各有权威家(夹名/台账行),文档不再背第二份。
 * @param doc 设计文档全文
 * @returns 错误列表(空 = 全合法)
 */
export function validateDesignDoc(doc: string): string[] {
  const { errors, body: rawBody } = checkOptionalHeader(doc);
  const body = stripFences(rawBody); // 结构判据一律在剥围栏后的文本上做

  // 裸 supersedes 行守卫:头只认三行围栏形式,正文里的裸行说明作者想 supersede 但格式
  // 手滑——静默当散文放行会让目标存在性检查整个失效,在落盘前咬住(围栏里的示例已剥,不误伤)。
  if (/^supersedes:/m.test(body)) {
    errors.push("bare `supersedes:` line in body — use the 3-line frontmatter block: --- / supersedes: <requirement-id> / ---");
  }

  for (const line of body.split("\n")) {
    const m = line.match(/^(##\s+.+?)\s*$/);
    if (m && !SECTION_SET.has(m[1]!)) {
      errors.push(`illegal section name: "${m[1]}"`);
    }
  }
  for (const sec of PLAN_REQUIRED_SECTIONS) {
    if (!hasSection(body, sec)) {
      errors.push(`missing required section: "${sec}"`);
      continue;
    }
    const content = sectionBody(body, sec);
    if (content === null || content.trim().length === 0) {
      errors.push(`required section is empty: "${sec}"`);
    }
  }
  return errors;
}

function main(): void {
  const path = process.argv[2] ?? "";
  const slug = process.argv[3]; // 可选:给了才做 supersedes 目标存在性检查
  const doc = readFileOrExit(path, "sf-design-validate"); // 读不了 → exit 2(不返回)
  const errors = validateDesignDoc(doc);
  // supersedes 目标存在性:格式对但夹不存在 = 指错号,在落盘前抓住(6.3 关账才发现就晚了)
  const { supersedes } = checkOptionalHeader(doc);
  if (slug && supersedes && !existsSync(expandTilde(requirementDir(slug, supersedes)))) {
    errors.push(`supersedes target not found: ${supersedes} (no such requirement folder under ${slug})`);
  }
  process.stdout.write(JSON.stringify({ ok: errors.length === 0, errors }));
  process.exit(errors.length === 0 ? 0 : 1);
}

if (import.meta.main) { main(); }
