// scenario.ts — 场景结构(I5,SC-4)。拆 ### 块、校验 Given/When/Then + Traces 行;提取 Traces 引用。
import { parseRefs } from "./contracts.ts";

export interface ScenarioBlock {
  title: string;
  body: string;
  traces: string[]; // 该块 Traces 行里的 SC/CN(用 contracts.parseRefs)
}

/** 把场景文本拆成 ### 块。 */
export function extractScenarios(text: string): ScenarioBlock[] {
  const lines = text.split("\n");
  const blocks: ScenarioBlock[] = [];
  let cur: { title: string; body: string[] } | null = null;
  const flush = () => {
    if (cur) {
      const body = cur.body.join("\n");
      const tracesLine = cur.body.find((l) => /\|\s*Traces\s*\|/.test(l)) ?? "";
      blocks.push({ title: cur.title, body, traces: parseRefs(tracesLine) });
    }
  };
  for (const line of lines) {
    if (/^###\s/.test(line)) {
      flush();
      cur = { title: line.replace(/^###\s+/, "").trim(), body: [] };
    } else if (cur) {
      cur.body.push(line);
    }
  }
  flush();
  return blocks;
}

/** 校验单个场景块结构:Given/When/Then 齐 + 至少一个 Traces 引用。 */
export function validateScenario(block: ScenarioBlock): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!/\bGiven\b/.test(block.body)) errors.push(`${block.title}: missing Given`);
  if (!/\bWhen\b/.test(block.body)) errors.push(`${block.title}: missing When`);
  if (!/\bThen\b/.test(block.body)) errors.push(`${block.title}: missing Then`);
  if (block.traces.length === 0) errors.push(`${block.title}: missing Traces row`);
  return { ok: errors.length === 0, errors };
}
