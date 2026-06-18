/**
 * @fileoverview plan.md(冻结设计文档)的结构校验纯逻辑。
 * 冻结文档落盘即定格:十二段全必在(无内容写"无"),段名闭集,可选 supersedes 头格式严格。
 */
import { isRequirementId } from "./requirement.ts";
import { stripFences, sectionBody } from "./markdown.ts";

/** 冻结 design doc 的全部合法段名(由 plan 一次产出,无下游回填段)。 */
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

// 落盘必在的段:十二段全必在(无内容写"无",不许整段缺席)。
const PLAN_REQUIRED_SECTIONS: readonly string[] = [...SECTION_SET];

/** 判定某个 `## ` 段标题是否作为整行出现在文本中。 */
export function hasSection(text: string, header: string): boolean {
  const escaped = header.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escaped}\\s*$`, "m").test(text);
}

/**
 * 校验可选的 supersedes 头。形状必须严格三行:`---` / `supersedes: <需求号>` / `---`,别的键一律拒。
 * @returns 错误列表 + 剥头之后的正文(供段名检查)+ 解析出的 supersedes 值
 */
export function checkOptionalHeader(doc: string): { errors: string[]; body: string; supersedes: string | null } {
  if (!doc.startsWith("---\n")) {
    return { errors: [], body: doc, supersedes: null };
  }
  const m = doc.match(/^---\n([^\n]*)\n---\n?/);
  if (!m) {
    return { errors: ["unclosed frontmatter (only a single `supersedes: <requirement-id>` line is allowed)"], body: doc, supersedes: null };
  }
  const kv = m[1]!.match(/^supersedes:\s*(\S+)\s*$/);
  if (!kv) {
    return { errors: [`illegal header line "${m[1]}" (only \`supersedes: <requirement-id>\` is allowed)`], body: doc.slice(m[0].length), supersedes: null };
  }
  if (!isRequirementId(kv[1]!)) {
    return { errors: [`supersedes value "${kv[1]}" is not a requirement id (USER-TYPE-BRANCH-YYYYMMDD-HHMMSS)`], body: doc.slice(m[0].length), supersedes: null };
  }
  return { errors: [], body: doc.slice(m[0].length), supersedes: kv[1]! };
}

/**
 * 校验设计文档结构:① supersedes 头合法;② 每个 `## ` 段在 SECTION_SET 内;③ 必备十二段在场且正文非空。
 * @returns 错误列表(空 = 全合法)
 */
export function validateDesignDoc(doc: string): string[] {
  const { errors, body: rawBody } = checkOptionalHeader(doc);
  const body = stripFences(rawBody); // 结构判据一律在剥围栏后的文本上做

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
