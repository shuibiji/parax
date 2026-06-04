// traceability.ts — SC/CN 可追溯(I5,SC-2/4/11)。复用 contracts 的单一正则;
// 这里负责"从设计文档抽出声明的 SC/CN id" + 覆盖报告;Premises 计数转出。
import { parseRefs, tracesCoverage, countPremises, extractSection } from "./contracts.ts";

export { countPremises };

/** 从设计文档声明处抽 SC/CN id(## Success Criteria + ## Constraints 段,用 contracts 单一正则)。 */
export function declaredIds(designText: string): string[] {
  const sc = extractSection(designText, "## Success Criteria");
  const cn = extractSection(designText, "## Constraints");
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of [...parseRefs(sc), ...parseRefs(cn)]) {
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

/** 覆盖报告:设计文档声明的 id vs 场景 Traces 行(只认 Traces,SC-4)。 */
export function coverageReport(designText: string, scenariosText: string): { covered: string[]; uncovered: string[] } {
  return tracesCoverage(declaredIds(designText), scenariosText);
}
