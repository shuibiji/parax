// traceability.ts — SC/CN 引用解析 + Traces 行覆盖统计。
// SC/CN 解析:唯一锚定正则(前界非字母数字 + 后界非数字 → SC-1 不吃进 SC-10)
// ───────────────────────────────────────────────────────────────────────

/** 唯一的 SC/CN 引用正则。case、review、覆盖统计都用它,不另写匹配器。
 *  两侧边界都挡字母/数字/下划线:SC-1 不吃进 SC-10、也不误匹配 SC-1abc / x_SC-1。 */
export const REF_REGEX = /(?<![A-Za-z0-9_])(SC|CN)-\d+(?![A-Za-z0-9_])/g;

/** 解析文本中的 SC/CN 引用,按首次出现顺序去重返回(如 ["SC-1","CN-1"])。 */
export function parseRefs(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of text.matchAll(REF_REGEX)) {
    const id = m[0];
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

// ───────────────────────────────────────────────────────────────────────
// 覆盖:只认 Traces 表行(不认散文),用上面同一正则
// ───────────────────────────────────────────────────────────────────────

/** 判定一行是否 Traces 表行(形如 `| Traces | SC-1 | CN-1 |`)。 */
function isTracesRow(line: string): boolean {
  return /\|\s*Traces\s*\|/.test(line);
}

/**
 * 覆盖统计:只从场景的 Traces 表行收集引用,判定每个声明 id 是否被覆盖。散文里的提及不计。
 * @param declaredIds 设计文档声明的 SC/CN id 集
 * @param scenariosText 场景文件全文
 * @returns covered/uncovered 两个 id 列表
 */
export function tracesCoverage(
  declaredIds: string[],
  scenariosText: string,
): { covered: string[]; uncovered: string[] } {
  const refs = new Set<string>();
  for (const line of scenariosText.split("\n")) {
    if (isTracesRow(line)) {
      for (const id of parseRefs(line)) {refs.add(id);}
    }
  }
  const covered: string[] = [];
  const uncovered: string[] = [];
  for (const id of declaredIds) {(refs.has(id) ? covered : uncovered).push(id);}
  return { covered, uncovered };
}
