// sf-gate.ts — bin 命令(P1 脊柱):跑某阶段门禁 → 退出码(SC-3)。
// 用法:bun sf-gate.ts <phase> <docPath> [--code]
//   phase ∈ case-review | implement | review | reflect
// 消费方契约:exit 0 = 门禁 PASS(继续);exit 1 = FAIL(stdout 打 prompt 提示缺哪步)。
import { caseReviewGate, implementGate, reviewGate, reflectGate } from "../gates.ts";
import type { GateResult } from "../gates.ts";
import { verdictToExit } from "./exit.ts";
import { readFileOrExit } from "./read.ts";

/** phase + doc 文本 + code 标志 → GateResult。未知 phase → 抛错(非零退出)。 */
function runGate(phase: string, doc: string, code: boolean): GateResult {
  switch (phase) {
    case "case-review":
      return caseReviewGate(doc);
    case "implement":
      return implementGate(doc, code);
    case "review":
      return reviewGate(doc);
    case "reflect":
      return reflectGate(doc, code);
    default:
      throw new RangeError(`sf-gate: unknown phase "${phase}" (case-review|implement|review|reflect)`);
  }
}

/** 解析 argv → 读 doc → 跑门禁 → FAIL 打 prompt → 退出码翻译。 */
function main(): void {
  const phase = process.argv[2] ?? "";
  const docPath = process.argv[3] ?? "";
  const code = process.argv.includes("--code");
  const doc = readFileOrExit(docPath, "sf-gate");
  const result = runGate(phase, doc, code);
  if (result.verdict === "FAIL" && result.prompt) process.stdout.write(result.prompt);
  process.exit(verdictToExit(result.verdict));
}

if (import.meta.main) main();
