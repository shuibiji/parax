// sf-scenario-validate.ts — bin 命令(P2):校验场景结构(SC-2,门禁式)。
// 用法:bun sf-scenario-validate.ts <scenariosPath>
// 消费方契约:stdout = {ok, errors[]} JSON;任一块结构非法 → exit 1,否则 exit 0。
import { extractScenarios, validateScenario } from "../scenario.ts";
import { readFileOrExit } from "./read.ts";

function main(): void {
  const text = readFileOrExit(process.argv[2] ?? "", "sf-scenario-validate");
  const errors: string[] = [];
  for (const block of extractScenarios(text)) {
    const r = validateScenario(block);
    if (!r.ok) errors.push(...r.errors);
  }
  const ok = errors.length === 0;
  process.stdout.write(JSON.stringify({ ok, errors }));
  process.exit(ok ? 0 : 1);
}

if (import.meta.main) main();
