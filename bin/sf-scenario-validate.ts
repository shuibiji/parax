// sf-scenario-validate.ts — bin 命令(P2):校验场景结构(SC-2/4,门禁式)。
// 用法:bun sf-scenario-validate.ts <scenariosPath>
// 消费方契约:stdout = {ok, errors[]} JSON;任一块结构非法 → exit 1,否则 exit 0;路径读不了 → exit 2。
// 场景结构逻辑内联(单消费者);共享单一正则走 lib/contracts.ts。
import { parseRefs } from "../lib/contracts.ts";
import { readFileOrExit } from "../lib/read.ts";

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
  if (!/\bGiven\b/.test(block.body)) {errors.push(`${block.title}: missing Given`);}
  if (!/\bWhen\b/.test(block.body)) {errors.push(`${block.title}: missing When`);}
  if (!/\bThen\b/.test(block.body)) {errors.push(`${block.title}: missing Then`);}
  if (block.traces.length === 0) {errors.push(`${block.title}: missing Traces row`);}
  return { ok: errors.length === 0, errors };
}

function main(): void {
  const text = readFileOrExit(process.argv[2] ?? "", "sf-scenario-validate");
  const errors: string[] = [];
  for (const block of extractScenarios(text)) {
    const r = validateScenario(block);
    if (!r.ok) {errors.push(...r.errors);}
  }
  const ok = errors.length === 0;
  process.stdout.write(JSON.stringify({ ok, errors }));
  process.exit(ok ? 0 : 1);
}

if (import.meta.main) {main();}
