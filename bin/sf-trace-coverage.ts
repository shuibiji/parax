// sf-trace-coverage.ts — SC/CN 覆盖率:声明的 id 有多少被场景 Traces 行覆盖。
// 用法:bun sf-trace-coverage.ts <docPath> <scenariosPath>
// 消费方契约:stdout = {covered[],uncovered[]} JSON(exit 0;覆盖缺口由调用方决策)。
// 可追溯逻辑内联(单消费者);共享正则走 lib/traceability.ts。
import { parseRefs, tracesCoverage } from "../lib/traceability.ts";
import { extractSection } from "../lib/sections.ts";
import { readFileOrExit } from "../lib/file-helpers.ts";

/** 从设计文档声明处抽 SC/CN id(## Success Criteria + ## Constraints 段,用 traceability 的正则)。 */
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

/**
 * 覆盖报告:设计文档声明的 id 有多少被场景 Traces 行覆盖(只认 Traces 行,不认散文)。
 * @param designText 设计文档全文
 * @param scenariosText 场景文件全文
 * @returns covered/uncovered 两个 id 列表
 */
export function coverageReport(designText: string, scenariosText: string): { covered: string[]; uncovered: string[] } {
  return tracesCoverage(declaredIds(designText), scenariosText);
}

function main(): void {
  const doc = readFileOrExit(process.argv[2] ?? "", "sf-trace-coverage");
  const scenarios = readFileOrExit(process.argv[3] ?? "", "sf-trace-coverage");
  process.stdout.write(JSON.stringify(coverageReport(doc, scenarios)));
}

if (import.meta.main) {main();}
